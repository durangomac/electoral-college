import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, of, map, catchError } from 'rxjs';
import { Candidate, Dataset } from '../models';

/**
 * Row schema for the external file we’ll generate:
 *  - district: e.g., "WA-01", "NE-02", "AK-AL"
 *  - state: 2-letter USPS code
 *  - demPct / gopPct: presidential two-party vote share percentages (0–100)
 *  - margin: demPct - gopPct (positive means Dem won)
 */
export interface DistrictPresResult {
  district: string;
  state: string;
  demPct: number;
  gopPct: number;
  margin: number;
  // Optional raw votes if present in the source file
  demVotes?: number;
  gopVotes?: number;
  totalVotes?: number;
}

@Injectable({ providedIn: 'root' })
export class DataService {
  constructor(private http: HttpClient) {}

  /** Load raw presidential results by congressional district for a given year. */
  private loadByDistrict(year: number): Observable<DistrictPresResult[]> {
    const y = Number(year);
    const url = `assets/data/president_${y}_by_cd.json`;
    return this.http.get<DistrictPresResult[]>(url);
  }

  /** Map the district rows into the app's Dataset shape. */
  private mapDistrictRowsToDataset(rows: DistrictPresResult[], year: number): Dataset {
    const candidates: Candidate[] = [
      { id: 'dem', name: 'Democratic', color: '#1f77b4' },
      { id: 'gop', name: 'Republican', color: '#d62728' },
    ];

    type DistrictVote = { state: string; district: string; votes: { dem: number; gop: number } };

    const districtResults: DistrictVote[] = rows.map((r) => {
      // Prefer raw votes when provided; fall back to percentages if needed
      let dem = r.demVotes ?? null;
      let gop = r.gopVotes ?? null;
      if ((dem == null || gop == null) && r.totalVotes != null && r.demPct != null && r.gopPct != null) {
        dem = Math.round((r.demPct / 100) * r.totalVotes);
        gop = Math.round((r.gopPct / 100) * r.totalVotes);
      }
      if (dem == null || gop == null) {
        throw new Error(`Missing vote totals for ${r.district} (${r.state}).`);
      }
      return { state: r.state, district: r.district, votes: { dem, gop } };
    });

    // Aggregate state popular votes
    const stateAgg = new Map<string, { dem: number; gop: number }>();
    for (const d of districtResults) {
      const cur = stateAgg.get(d.state) ?? { dem: 0, gop: 0 };
      cur.dem += d.votes.dem;
      cur.gop += d.votes.gop;
      stateAgg.set(d.state, cur);
    }
    const statePopularVotes = Array.from(stateAgg.entries()).map(([state, totals]) => ({ state, totalVotes: totals }));

    // Minimal placeholders for EV metadata; can be filled elsewhere
    const evMetaByState: Record<string, { state: string; districts: number; senators: number }> = {};
    const actualEVCast: Record<string, { dem: number; gop: number }> = {};

    return {
      meta: { year, candidates },
      evMetaByState,
      statePopularVotes,
      districtResults,
      actualEVCast,
    } as Dataset;
  }

  /**
   * Public API: load the dataset for a given year from assets/data/president_${year}_by_cd.json.
   * Emits null if the file is missing, allowing the UI to show a friendly error.
   */
  public loadDataset(year: number): Observable<Dataset | null> {
    const y = Number(year);
    return this.loadByDistrict(y).pipe(
      map((rows) => this.mapDistrictRowsToDataset(rows, y)),
      catchError(() => of(null))
    );
  }

  // Aliases so callers can use any of these names
  public fetchDataset(year: number): Observable<Dataset | null> { return this.loadDataset(year); }
  public getDataset(year: number): Observable<Dataset | null> { return this.loadDataset(year); }
  public getDatasetFromFile(year: number): Observable<Dataset | null> { return this.loadDataset(year); }
  public load(year: number): Observable<Dataset | null> { return this.loadDataset(year); }
}
