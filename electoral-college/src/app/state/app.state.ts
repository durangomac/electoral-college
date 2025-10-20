import { createAction, createReducer, on, props, createSelector } from '@ngrx/store';
import { AllocationMode, ComputedEVs, Dataset } from '../models';

export interface AppState {
  year: number;
  dataset: Dataset | null;
  overrides: Record<string, AllocationMode>;
  computed: ComputedEVs | null;
}

export const initialState: AppState = {
  year: 2024,
  dataset: null,
  overrides: {},
  computed: null,
};

export const setDataset = createAction('[Data] Set Dataset', props<{ dataset: Dataset }>());
export const setYear = createAction('[Controls] Set Year', props<{ year: number }>());
export const setStateMode = createAction('[Controls] Set State Mode', props<{ state: string, mode: AllocationMode }>());
export const setComputed = createAction('[Compute] Set Computed', props<{ computed: ComputedEVs }>());
export const resetOverrides = createAction('[Controls] Reset Overrides');

export const reducer = createReducer(
  initialState,
  on(setDataset, (s, { dataset }) => ({ ...s, dataset })),
  on(setYear, (s, { year }) => ({ ...s, year })),
  on(setStateMode, (s, { state, mode }) => ({ ...s, overrides: { ...s.overrides, [state]: mode } })),
  on(resetOverrides, (s) => ({ ...s, overrides: {} })),
  on(setComputed, (s, { computed }) => ({ ...s, computed })),
);

export const selectState = (s: { app: AppState }) => s.app;
export const selectDataset = createSelector(selectState, s => s.dataset);
export const selectYear = createSelector(selectState, s => s.year);
export const selectOverrides = createSelector(selectState, s => s.overrides);
export const selectComputed = createSelector(selectState, s => s.computed);
