import { Component, EventEmitter, Input, Output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AllocationMode } from '../../models';

@Component({
  selector: 'app-state-controls',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './state-controls.component.html',
  styleUrls: ['./state-controls.component.scss']
})
export class StateControlsComponent {
  @Input() states: string[] = [];
  @Input() overrides: Record<string, AllocationMode> = {};
  @Output() changeMode = new EventEmitter<{ state: string, mode: AllocationMode }>();

  defaultMode: AllocationMode = 'actual';
  modes: { key: AllocationMode, label: string }[] = [
    { key: 'actual', label: 'Actual (certified)' },
    { key: 'by_district', label: 'By District (+2 statewide)' },
    { key: 'state_proportional', label: 'Statewide Proportional' },
    { key: 'national_popular', label: 'National Popular Winner' },
    { key: 'national_proportional', label: 'National Proportional'},
  ];
  allMode: AllocationMode = this.defaultMode;

  onModeChange(state: string, mode: AllocationMode) {
    this.changeMode.emit({ state, mode });
  }

  onModeChangeAll(mode: AllocationMode) {
  for (const s of this.states) {
    this.onModeChange(s, mode);
  }
}
}