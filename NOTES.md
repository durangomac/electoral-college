## How allocation modes are computed

**actual**: uses the certified EV distribution per state from your dataset (`actualEVCast`).

**by_district**: awards 1 EV per congressional district to the district-level winner, plus the 2 senate EVs to the statewide popular-vote winner.

**state_proportional**: splits *all* of a state's EVs among candidates by the **Hamilton (largest remainder)** method, based on the *statewide* popular vote share.

**national_popular**: gives *all* EVs of the state to the **national** popular-vote winner (NPVIC-style). If you prefer a national **proportional** variant, swap `national_popular` logic to a Hamilton allocation using `nationalTotals`.

## Plugging real data
- Load historical certified results per state into `actualEVCast` (by year).
- Load statewide vote totals into `statePopularVotes`.
- Load congressional-district results into `districtResults`. For at-large states, use one district (`AK-AL`, `WY-AL`, etc.).

You may store multiple years and expose a year selector that refetches the dataset.

## Extending the UI
- Add per-state EV breakdown tooltip by binding `computed.perState[STATE]` into map `title`/popover.
- Add a reset button (dispatch `resetOverrides`).
- Add a “preset” switch to apply a mode to all states at once.
- Add export to JSON / shareable URL by serializing `overrides`.
