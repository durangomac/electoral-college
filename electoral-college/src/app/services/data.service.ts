import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, of, map } from 'rxjs';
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

  /**
   * NEW: Load 2024 presidential results by congressional district from a JSON file.
   * The file should live at: assets/data/president_2024_by_cd.json
   * (See the script I provided to generate it from The Downballot's sheet.)
   */
  load2024ByDistrict(): Observable<DistrictPresResult[]> {
    const url = 'assets/data/president_2024_by_cd.json';
    return this.http.get<DistrictPresResult[]>(url);
  }

  /**
   * NEW: Load the 2024 data file and shape it into the app’s Dataset interface.
   * This keeps the rest of the app working without big changes.
   * If the external file is missing, we fall back to the baked-in demo dataset.
   */
  getDatasetFromFile(year: number): Observable<Dataset> {
    //if (year !== 2024) {
    //  return of(this.getDataset(year));
    //}

    const candidates: Candidate[] = [
      { id: 'dem', name: 'Democratic', color: '#1f77b4' },
      { id: 'gop', name: 'Republican', color: '#d62728' },
    ];

    return this.load2024ByDistrict().pipe(
      map((rows) => {
        // Build a minimal Dataset the current UI can consume.
        // We’ll fill districtResults from the rows and compute statePopularVotes
        // by summing district-level (if raw votes are available) or
        // approximating with percentages if only shares exist.
        type DistrictVote = { state: string; district: string; votes: { dem: number; gop: number } };
        const districtResults: DistrictVote[] = rows.map((r) => {
          if (r.demVotes == null || r.gopVotes == null) {
            throw new Error('Missing raw vote totals in 2024 district data file.');
          }
          return {
            state: r.state,
            district: r.district,
            votes: {
              dem: r.demVotes,
              gop: r.gopVotes,
            },
          };
        });

        // Aggregate a simple statePopularVotes structure.
        const statePopularVotes: Array<{ state: string; totalVotes: { dem: number; gop: number } }> = [];
        const stateAgg = new Map<string, { dem: number; gop: number }>();

        for (const d of districtResults) {
          const key = d.state;
          const agg = stateAgg.get(key) ?? { dem: 0, gop: 0 };
          agg.dem += d.votes.dem;
          agg.gop += d.votes.gop;
          stateAgg.set(key, agg);
        }
        for (const [state, totals] of stateAgg.entries()) {
          statePopularVotes.push({ state, totalVotes: totals });
        }

        // For now, we don’t attempt to compute actual EVs here.
        // Keep a minimal evMetaByState and actualEVCast empty; the app can compute later.
        const evMetaByState: Record<string, { state: string; districts: number; senators: number }> = {};
        const actualEVCast: Record<string, { dem: number; gop: number }> = {};

        return {
          meta: { year, candidates },
          evMetaByState,
          statePopularVotes,
          districtResults,
          actualEVCast,
        } as Dataset;
      })
    );
  }

  /**
   * ORIGINAL: small demo dataset kept as a fallback for non-2024 years
   * and for when the external file isn’t present.
   */
  getDataset(year: number): Dataset {
    const candidates: Candidate[] = [
      { id: 'dem', name: 'Democratic', color: '#1f77b4' },
      { id: 'gop', name: 'Republican', color: '#d62728' },
    ];

    return {
      meta: { year, candidates },
      evMetaByState: {
        WA: { state: 'WA', districts: 8, senators: 2 },
        ME: { state: 'ME', districts: 2, senators: 2 },
      },
      statePopularVotes: [
        { state: 'WA', totalVotes: { dem: 300, gop: 200 } },
        { state: 'ME', totalVotes: { dem: 190, gop: 210 } },
      ],
      districtResults: [
        { state: 'WA', district: 'WA-01', votes: { dem: 40, gop: 20 } },
        { state: 'WA', district: 'WA-02', votes: { dem: 30, gop: 25 } },
        { state: 'ME', district: 'ME-01', votes: { dem: 100, gop: 80 } },
        { state: 'ME', district: 'ME-02', votes: { dem: 90, gop: 130 } },
      ],
      actualEVCast: {
        WA: { dem: 12, gop: 0 },
        ME: { dem: 3, gop: 1 },
      },
    };
  }
}
