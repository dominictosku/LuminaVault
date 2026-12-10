import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import {
  AuthResponse,
  AuthStatus,
  TwoFactorEnableResult,
  TwoFactorSetup,
  TwoFactorStatus,
} from '../models';

@Injectable({ providedIn: 'root' })
export class AuthApi {
  private http = inject(HttpClient);

  authStatus() {
    return this.http.get<AuthStatus>('/api/auth/status');
  }

  login(username: string, password: string, totpCode?: string, recoveryCode?: string) {
    return this.http.post<AuthResponse>('/api/auth/login', {
      username,
      password,
      totpCode: totpCode || null,
      recoveryCode: recoveryCode || null,
    });
  }

  twoFactorStatus() {
    return this.http.get<TwoFactorStatus>('/api/auth/2fa/status');
  }

  twoFactorSetup() {
    return this.http.post<TwoFactorSetup>('/api/auth/2fa/setup', {});
  }

  twoFactorEnable(code: string) {
    return this.http.post<TwoFactorEnableResult>('/api/auth/2fa/enable', { code });
  }

  twoFactorDisable(password: string) {
    return this.http.post<TwoFactorStatus>('/api/auth/2fa/disable', { password });
  }

  register(username: string, password: string, setupSecret?: string) {
    return this.http.post<AuthResponse>('/api/auth/register', {
      username,
      password,
      setupSecret: setupSecret || null,
    });
  }

  changePassword(currentPassword: string, newPassword: string) {
    return this.http.post<AuthResponse>('/api/auth/change-password', {
      currentPassword,
      newPassword,
    });
  }
}
