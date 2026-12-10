import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { UserPreferencesService } from '../../core/user-preferences';

@Component({
  selector: 'app-settings-preferences',
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<section class="surface p-5 space-y-4">
    <h2 class="font-medium">Display preferences</h2>
    <label class="block"
      >Number and currency locale
      <select
        class="select mt-2"
        [ngModel]="prefs.preferences().locale"
        (ngModelChange)="prefs.update({ locale: $event })"
      >
        <option value="de-CH">Switzerland · Deutsch</option>
        <option value="fr-CH">Switzerland · Français</option>
        <option value="it-CH">Switzerland · Italiano</option>
        <option value="en-GB">English · UK</option>
        <option value="en-US">English · US</option>
        <option value="de-DE">Deutsch · Deutschland</option>
        <option value="fr-FR">Français · France</option>
      </select>
    </label>
    <label class="block"
      >Display currency
      <select
        class="select mt-2"
        [ngModel]="prefs.preferences().baseCurrency"
        (ngModelChange)="prefs.update({ baseCurrency: $event })"
      >
        <option value="">Original currencies</option>
        @for (code of currencies(); track code) {
          <option [value]="code">{{ code }}</option>
        }
      </select>
    </label>
    <p class="text-sm text-slate-400">
      Display amounts use your latest saved exchange rates. Original amounts remain in exports and
      forms; currencies without a rate keep their original label. Add rates in Exchange rates.
    </p>
    <label class="flex gap-2"
      ><input
        type="checkbox"
        [ngModel]="prefs.preferences().privacy"
        (ngModelChange)="prefs.update({ privacy: $event })"
      />
      Hide displayed balances</label
    >
    <label class="block"
      >Receipt language
      <select
        class="select mt-2"
        [ngModel]="prefs.preferences().ocrLanguage"
        (ngModelChange)="prefs.update({ ocrLanguage: $event })"
      >
        <option value="eng">English</option>
        <option value="eng+deu">English and German</option>
      </select>
    </label>
    <p class="text-xs text-slate-400">These preferences are saved on this device.</p>
  </section>`,
})
export class SettingsPreferencesComponent {
  protected prefs = inject(UserPreferencesService);
  currencies() {
    return Object.keys(this.prefs.rates()).sort();
  }
  constructor() {
    this.prefs.loadRates();
  }
}
