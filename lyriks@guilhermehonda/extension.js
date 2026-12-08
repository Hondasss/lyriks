// Lyriks — recorte ao vivo da tela de letras do Spotify (GNOME Shell 46)
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';
import Clutter from 'gi://Clutter';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

// Espera a animação de minimizar terminar antes de "desminimizar" escondido.
const MINIMIZE_ANIMATION_MS = 450;
// Depois de esconder, ignora mudanças de foco por este tempo (µs).
const FOCUS_GRACE_US = 600 * 1000;

const log = msg => console.log(`[lyriks] ${msg}`);

export default class LyriksExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._window = null;
        this._actor = null;
        this._clone = null;
        this._windowSignals = [];
        this._actorSignals = [];
        this._pending = new Map();
        this._timeouts = new Set();
        this._hidden = false;
        this._ignoreFocusUntil = 0;

        this._drag = null;
        this._grab = null;

        // Caixa flutuante que mostra o recorte.
        this._box = new St.Widget({
            name: 'lyriksOverlay',
            clip_to_allocation: true,
            reactive: false,
            visible: false,
            layout_manager: new Clutter.FixedLayout(),
        });
        this._chromeAdded = false;
        this._setupChrome();

        // Botão direito + arrastar = mover o recorte.
        this._box.connect('button-press-event', (_a, e) => this._onPress(e));
        this._box.connect('motion-event', (_a, e) => this._onMotion(e));
        this._box.connect('button-release-event', (_a, e) => this._onRelease(e));

        this._settingsId = this._settings.connect('changed', (_s, key) => {
            if (key === 'draggable')
                this._setupChrome();
            this._updateLayout();
        });
        this._windowCreatedId = global.display.connect('window-created',
            (_d, w) => this._watchWindow(w));
        this._monitorsId = Main.layoutManager.connect('monitors-changed',
            () => this._updateLayout());

        this._scanWindows();
        log('ativada');
    }

    disable() {
        for (const id of this._timeouts)
            GLib.source_remove(id);
        this._timeouts.clear();

        this._endDrag(false);
        this._detach();

        for (const w of [...this._pending.keys()])
            this._unwatch(w);

        global.display.disconnect(this._windowCreatedId);
        Main.layoutManager.disconnect(this._monitorsId);
        this._settings.disconnect(this._settingsId);

        if (this._chromeAdded)
            Main.layoutManager.removeChrome(this._box);
        this._box.destroy();
        this._box = null;
        this._settings = null;
        log('desativada');
    }

    // ---------- Arrastar com o botão direito ----------

    _setupChrome() {
        // Com "arrastar" ligado, o recorte recebe cliques; desligado, os cliques
        // passam direto para as janelas de baixo.
        const draggable = this._settings.get_boolean('draggable');
        if (this._chromeAdded)
            Main.layoutManager.removeChrome(this._box);
        this._box.reactive = draggable;
        Main.layoutManager.addTopChrome(this._box, {
            affectsInputRegion: draggable,
            trackFullscreen: true,
        });
        this._chromeAdded = true;
    }

    _onPress(event) {
        if (event.get_button() !== Clutter.BUTTON_SECONDARY)
            return Clutter.EVENT_PROPAGATE;
        const [sx, sy] = event.get_coords();
        this._drag = {dx: sx - this._box.x, dy: sy - this._box.y};
        this._grab = global.stage.grab(this._box);
        global.display.set_cursor(Meta.Cursor.MOVE_OR_RESIZE_WINDOW);
        return Clutter.EVENT_STOP;
    }

    _onMotion(event) {
        if (!this._drag)
            return Clutter.EVENT_PROPAGATE;
        const [sx, sy] = event.get_coords();
        this._box.set_position(Math.round(sx - this._drag.dx), Math.round(sy - this._drag.dy));
        return Clutter.EVENT_STOP;
    }

    _onRelease(event) {
        if (!this._drag || event.get_button() !== Clutter.BUTTON_SECONDARY)
            return Clutter.EVENT_PROPAGATE;
        this._endDrag(true);
        return Clutter.EVENT_STOP;
    }

    _endDrag(save) {
        if (!this._drag)
            return;
        this._drag = null;
        this._grab?.dismiss();
        this._grab = null;
        global.display.set_cursor(Meta.Cursor.DEFAULT);

        if (!save)
            return;
        // Salva a nova posição (relativa ao monitor principal).
        const mon = Main.layoutManager.primaryMonitor;
        const x = Math.max(0, this._box.x - mon.x);
        const y = Math.max(0, this._box.y - mon.y);
        this._settings.set_double('position-x', x);
        this._settings.set_double('position-y', y);
    }

    // ---------- Encontrar a janela do Spotify ----------

    _isSpotify(w) {
        if (!w || w.get_window_type() !== Meta.WindowType.NORMAL)
            return false;
        const cls = `${w.get_wm_class() ?? ''} ${w.get_wm_class_instance() ?? ''}`;
        return cls.toLowerCase().includes('spotify');
    }

    _scanWindows() {
        for (const a of global.get_window_actors())
            this._watchWindow(a.meta_window);
    }

    _watchWindow(w) {
        if (!w || this._pending.has(w))
            return;
        if (this._isSpotify(w)) {
            this._attach(w);
            return;
        }
        // O Spotify define a classe da janela (WM_CLASS) só depois de abrir,
        // então observamos as janelas até descobrir quem é o Spotify.
        const ids = [
            w.connect('notify::wm-class', () => {
                if (this._isSpotify(w)) {
                    this._unwatch(w);
                    this._attach(w);
                }
            }),
            w.connect('unmanaged', () => this._unwatch(w)),
        ];
        this._pending.set(w, ids);
    }

    _unwatch(w) {
        const ids = this._pending.get(w);
        if (!ids)
            return;
        ids.forEach(id => w.disconnect(id));
        this._pending.delete(w);
    }

    _attach(w) {
        if (this._window)
            return;
        const actor = w.get_compositor_private();
        if (!actor) {
            // O ator da janela ainda não existe: tenta de novo logo em seguida.
            this._later(50, () => this._attach(w));
            return;
        }

        this._window = w;
        this._actor = actor;
        this._clone = new Clutter.Clone({source: actor});
        this._box.add_child(this._clone);

        this._windowSignals = [
            w.connect('size-changed', () => this._updateLayout()),
            w.connect('notify::minimized', () => this._onMinimizedChanged()),
            w.connect('notify::appears-focused', () => this._onFocusChanged()),
            w.connect('unmanaged', () => {
                this._detach();
                this._scanWindows();
            }),
        ];
        this._actorSignals = [
            actor.connect('notify::size', () => this._updateLayout()),
            actor.connect('destroy', () => this._detach()),
        ];

        log(`Spotify encontrado: "${w.get_title()}" (${w.get_wm_class()})`);
        this._updateLayout();

        if (w.minimized && this._settings.get_boolean('fake-minimize'))
            this._hideSpotify();
    }

    _detach() {
        if (!this._window)
            return;

        if (this._hidden)
            this._restoreActor();

        this._windowSignals.forEach(id => this._window.disconnect(id));
        this._windowSignals = [];
        this._actorSignals.forEach(id => this._actor.disconnect(id));
        this._actorSignals = [];

        this._clone?.destroy();
        this._clone = null;
        this._window = null;
        this._actor = null;
        this._hidden = false;
        this._box?.hide();
    }

    // ---------- Recorte e posição ----------

    _updateLayout() {
        if (!this._box)
            return;
        if (!this._window || !this._clone) {
            this._box.hide();
            return;
        }

        const s = this._settings;
        const frame = this._window.get_frame_rect();
        const buffer = this._window.get_buffer_rect();
        if (frame.width <= 0 || frame.height <= 0)
            return;

        const scale = Math.max(0.05, s.get_double('scale'));
        const cropX = frame.width * s.get_double('crop-x') / 100;
        const cropY = frame.height * s.get_double('crop-y') / 100;
        const cropW = Math.max(1, frame.width * s.get_double('crop-width') / 100);
        const cropH = Math.max(1, frame.height * s.get_double('crop-height') / 100);

        const boxW = Math.max(1, Math.round(cropW * scale));
        const boxH = Math.max(1, Math.round(cropH * scale));
        this._box.set_size(boxW, boxH);

        // O ator da janela inclui bordas/sombras (buffer); o recorte é
        // relativo à área visível da janela (frame).
        const offX = frame.x - buffer.x + cropX;
        const offY = frame.y - buffer.y + cropY;
        this._clone.set_scale(scale, scale);
        this._clone.set_position(-Math.round(offX * scale), -Math.round(offY * scale));

        const mon = Main.layoutManager.primaryMonitor;
        if (!mon)
            return;
        const posX = s.get_double('position-x');
        const x = posX < 0
            ? mon.x + Math.round((mon.width - boxW) / 2)
            : mon.x + Math.round(posX);
        const y = mon.y + Math.round(s.get_double('position-y'));
        this._box.set_position(x, y);
        this._box.opacity = Math.round(255 * Math.min(100, Math.max(0, s.get_double('opacity'))) / 100);
        this._box.show();
    }

    // ---------- "Falso minimizar" ----------

    _onMinimizedChanged() {
        const w = this._window;
        if (!w || !w.minimized || !this._settings.get_boolean('fake-minimize'))
            return;
        // Deixa a animação normal de minimizar acontecer e depois troca por "escondido".
        this._later(MINIMIZE_ANIMATION_MS, () => this._hideSpotify());
    }

    _hideSpotify() {
        const w = this._window;
        if (!w || !w.minimized)
            return;

        this._hidden = true;
        this._ignoreFocusUntil = GLib.get_monotonic_time() + FOCUS_GRACE_US;

        Main.wm.skipNextEffect(this._actor);
        w.unminimize();

        // Mesmo laço do main loop: nenhum quadro é desenhado com a janela visível.
        if (this._settings.get_string('hide-method') === 'hide')
            this._actor.hide();
        else
            this._actor.opacity = 0;

        w.lower();
        if (w.has_focus()) {
            const ws = global.workspace_manager.get_active_workspace();
            try {
                ws.focus_default_window(w, global.get_current_time());
            } catch (e) {
                logError(e, '[lyriks] focus_default_window');
            }
        }
        log('Spotify escondido (falso minimizar)');
    }

    _onFocusChanged() {
        const w = this._window;
        if (!w || !this._hidden || !w.appears_focused)
            return;
        if (GLib.get_monotonic_time() < this._ignoreFocusUntil)
            return;
        // O usuário voltou para o Spotify (Dock, Alt+Tab…): mostra de novo.
        this._restoreActor();
        w.raise();
        log('Spotify restaurado');
    }

    _restoreActor() {
        this._hidden = false;
        if (!this._actor)
            return;
        this._actor.opacity = 255;
        this._actor.show();
    }

    // ---------- Utilitário ----------

    _later(ms, fn) {
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            this._timeouts.delete(id);
            fn();
            return GLib.SOURCE_REMOVE;
        });
        this._timeouts.add(id);
    }
}
