import { ChangeDetectionStrategy, Component } from '@angular/core';
import { PlannerComponent } from './planner';

@Component({
  selector: 'app-planner-entry',
  imports: [PlannerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@defer (on viewport) {
      <app-planner />
    } @placeholder {
      <div class="h-screen grid place-items-center" role="status">Loading 3D planner…</div>
    }`,
})
export class PlannerEntryComponent {}
