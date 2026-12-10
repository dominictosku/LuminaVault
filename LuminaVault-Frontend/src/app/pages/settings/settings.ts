import { SettingsPreferencesComponent } from './settings-preferences';
import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { SettingsCategoriesComponent } from './settings-categories';
import { SettingsConnectionComponent } from './settings-connection';
import { SettingsRatesComponent } from './settings-rates';
import { SettingsRulesComponent } from './settings-rules';
import { SettingsSecurityComponent } from './settings-security';

export type SettingsTab =
  'preferences' | 'assets' | 'finance' | 'rules' | 'rates' | 'security' | 'connection';

@Component({
  selector: 'app-settings',
  imports: [
    SettingsPreferencesComponent,
    SettingsCategoriesComponent,
    SettingsRulesComponent,
    SettingsRatesComponent,
    SettingsSecurityComponent,
    SettingsConnectionComponent,
  ],
  templateUrl: './settings.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsComponent {
  tab = signal<SettingsTab>('assets');

  readonly tabs: { id: SettingsTab; label: string }[] = [
    { id: 'preferences', label: 'Preferences' },
    { id: 'assets', label: 'Asset categories' },
    { id: 'finance', label: 'Transaction & subscription categories' },
    { id: 'rules', label: 'Category rules' },
    { id: 'rates', label: 'Exchange rates' },
    { id: 'security', label: 'Security' },
    { id: 'connection', label: 'Server connection' },
  ];

  title = computed(() => {
    if (this.tab() === 'assets') return 'Asset categories';
    if (this.tab() === 'rules') return 'Auto-categorization rules';
    if (this.tab() === 'rates') return 'Exchange rates';
    if (this.tab() === 'security') return 'Security';
    if (this.tab() === 'connection') return 'Server & Sync Connection';
    return 'Transaction & subscription categories';
  });

  setTab(tab: SettingsTab) {
    this.tab.set(tab);
  }
}
