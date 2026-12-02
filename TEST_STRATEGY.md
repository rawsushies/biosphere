# BIOSPHERE ZERO — Test Strategy

## Layers

| Layer | Tool | Location | Runs |
|---|---|---|---|
| Unit & integration (simulation, persistence) | Vitest (node) | `tests/*.test.ts` | `npm test` |
| Browser journeys | Playwright (Chromium, SwiftShader WebGL) | `e2e/*.spec.ts` | `npm run e2e` |
| Long-run ecological soak | tsx CLI | `scripts/soak.ts` | `npx tsx scripts/soak.ts <years> [seed]` |

Tests use a small 48×48 world (`tests/helpers.ts`) so the suite runs in ~15 s.

## Coverage map (requirement → test)

| Requirement | Test |
|---|---|
| Deterministic reproduction | `determinism.test.ts`: identical hashes for equal seeds, divergence for different seeds, batching independence, snapshot → restore → continue |
| Genetic inheritance | `genetics.test.ts`: crossover takes every gene from one parent (~50/50); clones with zero mutation are identical; `ecology.test.ts` checks children genes stay within a mutation step of a parent |
| Mutation boundaries & rate | `genetics.test.ts`: genes stay in [0,1] under 50× rates; observed mutation count within ±7% of `p × rate` |
| Food consumption | `ecology.test.ts`: bites never exceed plant energy minus reserve; sated herbivores cannot eat; assimilation loss accounted |
| Energy accounting | `ecology.test.ts`: ledger identity to 1e-6 with and without interventions; energy never negative/non-finite or above capacity |
| Organism death | `ecology.test.ts`: starvation (remains → detritus), old age, finite reserves without food |
| Reproduction constraints | `ecology.test.ts`: immaturity, low energy, cooldown and genetic incompatibility block reproduction; exact energy conservation; capacity cap |
| Predation | `ecology.test.ts`: kill transfers energy, conserves totals, records cause, triggers handling time |
| Species | `genetics.test.ts`: 2-means splits bimodal groups but not unimodal; species counters equal live counts |
| Population statistics | `statistics.test.ts`: Δpopulation = births − deaths per sample; causes sum to deaths; totals equal summed samples; merging exact; history bounded; Shannon & per-day rates |
| Spatial queries | `statistics.test.ts`: grid query equals brute force |
| Save/load integrity | `persistence.test.ts`: validation, JSON round trip, ten corruption cases rejected, v1 → v2 migration, IndexedDB (fake-indexeddb) save/list/load/delete with hash equality and identical continuation |
| Environmental interventions | `interventions.test.ts`: temperature, water add/drain, water level, vegetation clearing, introduce/cull, lab multipliers, triggered events, sanitisation, **deterministic replay from seed** |
| Product journeys | `e2e/app.spec.ts`: load & render (non-blank canvas, no console errors), run/pause/speed/step, dashboards & panels, organism selection by clicking in 3D + tracking, terrain inspection, lab interventions recorded, save → load → identical hash, seeded world regeneration |

## Principles

* Determinism is verified through `Simulation.hash()` equality, not by eyeballing.
* Tests assert conservation laws and invariants rather than specific ecological outcomes,
  so tuning constants does not break them.
* Ecological plausibility (coexistence, cycles, extinctions, speciation) is checked with
  multi-seed soak runs; results are reported in `IMPLEMENTATION_PLAN.md`.
