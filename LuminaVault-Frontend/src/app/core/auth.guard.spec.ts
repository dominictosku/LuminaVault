import { TestBed } from '@angular/core/testing';
import {
  ActivatedRouteSnapshot,
  CanActivateFn,
  Router,
  RouterStateSnapshot,
} from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { authGuard } from './auth.guard';
import { AuthService } from './auth.service';

describe('authGuard', () => {
  function setup(isAuthenticated: boolean) {
    const loginTree = { toString: () => '/login' };
    const createUrlTree = vi.fn().mockReturnValue(loginTree);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { isAuthenticated: () => isAuthenticated } },
        { provide: Router, useValue: { createUrlTree } },
      ],
    });
    return { createUrlTree, loginTree };
  }

  const run = () =>
    TestBed.runInInjectionContext(() =>
      (authGuard as CanActivateFn)({} as ActivatedRouteSnapshot, {} as RouterStateSnapshot),
    );

  it('allows navigation when authenticated', () => {
    const { createUrlTree } = setup(true);
    expect(run()).toBe(true);
    expect(createUrlTree).not.toHaveBeenCalled();
  });

  it('blocks and redirects to /login via UrlTree when not authenticated', () => {
    const { createUrlTree, loginTree } = setup(false);
    expect(run()).toBe(loginTree);
    expect(createUrlTree).toHaveBeenCalledWith(['/login']);
  });
});
