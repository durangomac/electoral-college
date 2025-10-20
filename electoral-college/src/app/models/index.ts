
export interface Candidate {
  id: string;   // 'dem' | 'gop' | 'other'
  name: string; // 'Democratic' etc.
  color: string;
}

export interface DistrictResult {
  state: string;                 // 'WA'
  district: string;              // 'WA-01' (or 'AK-AL')
  votes: Record<string, number>; // { dem: 123, gop: 111 }
}

export interface StatePopularVote {
  state: string;
  totalVotes: Record<string, number>;
}

export interface StateEVMeta {
  state: string;
  districts: number; // # House seats
  senators: number;  // usually 2
}

export type AllocationMode =
  | 'actual'
  | 'by_district'
  | 'state_proportional'
  | 'national_popular'
  | 'national_proportional';

export interface StateOverride {
  state: string;
  mode: AllocationMode;
}

export interface ElectionYearMeta {
  year: number;
  candidates: Candidate[];
}

export interface ActualEVCast {
  [state: string]: Record<string, number>; // { WA: { dem: 12, gop: 0 } }
}

export interface Dataset {
  meta: ElectionYearMeta;
  evMetaByState: Record<string, StateEVMeta>;
  statePopularVotes: StatePopularVote[];
  districtResults: DistrictResult[];
  actualEVCast: ActualEVCast;
}

export interface ComputedEVs {
  totalByCandidate: Record<string, number>;
  perState: Record<string, Record<string, number>>;
  // Optional UI artifacts produced by AllocationService.compute()
  perDistrictWinner?: Record<string, string>;   // e.g., { 'CO-03': 'gop' }
  statewideWinner?: Record<string, string>;     // e.g., { 'CO': 'dem' }
  evByState?: Record<string, number>;           // e.g., { 'CO': 10 }
  colors?: Record<string, string>;              // e.g., { dem: '#1f77b4', gop: '#d62728' }
  candidateOrder?: string[];                    // e.g., ['dem','gop']
}