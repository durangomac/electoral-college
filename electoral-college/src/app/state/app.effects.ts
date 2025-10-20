import { Injectable, inject } from '@angular/core';
import { Actions, createEffect, ofType } from '@ngrx/effects';
import { setYear, setDataset } from '../state/app.actions';
import { DataService } from '../services/data.service';
import { switchMap, map, catchError } from 'rxjs/operators';
import { of } from 'rxjs';

@Injectable()
export class AppEffects {
  // Use inject() so these are available during field initialization.
  private actions$ = inject(Actions);
  private data = inject(DataService);

  /**
   * When the year is set, load the dataset for that year and push it to the store.
   * Tries whichever DataService method you actually have.
   */
  loadOnYear$ = createEffect(() =>
    this.actions$.pipe(
      ofType(setYear),
      switchMap(({ year }) => {
        const svc: any = this.data as any;
        if (svc && typeof svc.getDatasetFromFile === 'function') return svc.getDatasetFromFile(year);
        if (svc && typeof svc.getDataset === 'function') return svc.getDataset(year);
        if (svc && typeof svc.loadDataset === 'function') return svc.loadDataset(year);
        if (svc && typeof svc.fetchDataset === 'function') return svc.fetchDataset(year);
        console.warn('[effects] No known DataService method to load dataset for year', year);
        return of(null);
      }),
      map((dataset) => setDataset({ dataset })),
      catchError((err) => {
        console.warn('[effects] loadOnYear$ failed', err);
        return of(setDataset({ dataset: null as any }));
      })
    )
  );
}