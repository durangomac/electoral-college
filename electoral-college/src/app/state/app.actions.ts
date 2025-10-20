// src/app/state/app.actions.ts
import { createAction, props } from '@ngrx/store';

export const setYear = createAction(
  '[App] Set Year',
  props<{ year: number }>()
);

export const setDataset = createAction(
  '[App] Set Dataset',
  props<{ dataset: any }>()
);

// Optional but likely used elsewhere in your app.component
export const setStateMode = createAction(
  '[App] Set State Mode',
  props<{ state: string; mode: 'actual' | 'by-district' }>()
);