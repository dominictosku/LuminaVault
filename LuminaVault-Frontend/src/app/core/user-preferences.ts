import { Injectable, inject, signal } from '@angular/core';
import { SettingsApi } from './data-access/settings-api';

export interface UserPreferences {
  locale: string;
  baseCurrency: string;
  privacy: boolean;
  ocrLanguage: 'eng' | 'eng+deu';
}
const defaults: UserPreferences = {
  locale: 'de-CH',
  baseCurrency: '',
  privacy: false,
  ocrLanguage: 'eng',
};
function read(): UserPreferences {
  try {
    const value = { ...defaults, ...JSON.parse(localStorage.getItem('lv_preferences') ?? '{}') };
    new Intl.NumberFormat(value.locale);
    if (value.baseCurrency && !/^[A-Z]{3}$/.test(value.baseCurrency)) return defaults;
    return value;
  } catch {
    return defaults;
  }
}
export const userPreferences = signal<UserPreferences>(read());
export const displayExchangeRates = signal<Record<string, number>>({ CHF: 1 });
export function updateUserPreferences(patch: Partial<UserPreferences>) {
  const value = { ...userPreferences(), ...patch };
  userPreferences.set(value);
  localStorage.setItem('lv_preferences', JSON.stringify(value));
}

@Injectable({ providedIn: 'root' })
export class UserPreferencesService {
  private api = inject(SettingsApi);
  readonly preferences = userPreferences.asReadonly();
  readonly rates = displayExchangeRates.asReadonly();
  update = updateUserPreferences;
  togglePrivacy() {
    updateUserPreferences({ privacy: !userPreferences().privacy });
  }
  loadRates() {
    this.api.listExchangeRates().subscribe({
      next: (rows) => {
        const rates: Record<string, number> = { CHF: 1 };
        for (const row of [...rows].sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate)))
          rates[row.currency] = row.rateToBase;
        displayExchangeRates.set(rates);
      },
      error: () => {},
    });
  }
}
