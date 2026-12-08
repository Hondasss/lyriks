// Preferências do Lyriks (GNOME Shell 46 / libadwaita)
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const HIDE_METHODS = [
    ['opacity', 'Transparente (recomendado)'],
    ['hide', 'Ocultar a janela'],
];

export default class LyriksPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window._settings = settings;

        const page = new Adw.PreferencesPage({
            title: 'Lyriks',
            icon_name: 'audio-x-generic-symbolic',
        });
        window.add(page);

        const spin = (group, key, title, subtitle, lower, upper, step, digits) => {
            const row = new Adw.SpinRow({
                title,
                subtitle,
                digits,
                adjustment: new Gtk.Adjustment({
                    lower, upper,
                    step_increment: step,
                    page_increment: step * 10,
                }),
            });
            settings.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
            group.add(row);
        };

        // Recorte
        const crop = new Adw.PreferencesGroup({
            title: 'Recorte',
            description: 'Área da janela do Spotify (em %) que aparece no topo. ' +
                'Ajuste com a tela de letras do Spotify aberta: o resultado muda na hora.',
        });
        page.add(crop);
        spin(crop, 'crop-x', 'Início horizontal', '% a partir da esquerda', 0, 100, 0.5, 1);
        spin(crop, 'crop-y', 'Início vertical', '% a partir do topo', 0, 100, 0.5, 1);
        spin(crop, 'crop-width', 'Largura', '% da largura da janela', 1, 100, 0.5, 1);
        spin(crop, 'crop-height', 'Altura', '% da altura da janela', 1, 100, 0.5, 1);

        // Exibição
        const display = new Adw.PreferencesGroup({title: 'Exibição'});
        page.add(display);
        spin(display, 'scale', 'Escala', '1 = tamanho original', 0.1, 3, 0.05, 2);
        spin(display, 'position-x', 'Posição horizontal', 'Em pixels; -1 = centralizado', -1, 10000, 1, 0);
        spin(display, 'position-y', 'Posição vertical', 'Em pixels a partir do topo da tela', 0, 10000, 1, 0);
        spin(display, 'opacity', 'Opacidade', '%', 10, 100, 5, 0);

        // Comportamento
        const behavior = new Adw.PreferencesGroup({title: 'Comportamento'});
        page.add(behavior);

        const drag = new Adw.SwitchRow({
            title: 'Arrastar com o botão direito',
            subtitle: 'Ligado: o recorte pode ser movido, mas bloqueia cliques na área dele. ' +
                'Desligado: os cliques passam para as janelas de baixo.',
        });
        settings.bind('draggable', drag, 'active', Gio.SettingsBindFlags.DEFAULT);
        behavior.add(drag);

        const fake = new Adw.SwitchRow({
            title: 'Falso minimizar',
            subtitle: 'Ao minimizar o Spotify, ele some da tela mas continua ' +
                'desenhando as letras. Para trazê-lo de volta, clique nele na Dock ou use Alt+Tab.',
        });
        settings.bind('fake-minimize', fake, 'active', Gio.SettingsBindFlags.DEFAULT);
        behavior.add(fake);

        const method = new Adw.ComboRow({
            title: 'Como esconder o Spotify',
            subtitle: 'Se o recorte congelar com um método, teste o outro',
            model: Gtk.StringList.new(HIDE_METHODS.map(m => m[1])),
        });
        method.selected = Math.max(0,
            HIDE_METHODS.findIndex(m => m[0] === settings.get_string('hide-method')));
        method.connect('notify::selected', () => {
            settings.set_string('hide-method', HIDE_METHODS[method.selected][0]);
        });
        behavior.add(method);
    }
}
