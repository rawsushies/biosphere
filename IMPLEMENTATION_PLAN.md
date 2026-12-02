# BIOSPHERE ZERO — Implementation Plan & Checklist

## Phases

| Phase | Scope | Status |
|---|---|---|
| A. Reconnaissance | Empty repository; Node 22, Chromium + Playwright 1.63 preinstalled; no external services | done |
| B. System design | Data model (`core/types.ts`), update order, module boundaries, worker protocol, docs | done |
| C1. Minimal ecosystem | Terrain, producers, herbivores, predators, energy, reproduction, inheritance, mutation, death, history | done |
| C2. Evolution | Species clustering & splits, reproductive isolation, lineages, extinction, radiation & bottleneck detection | done |
| C3. Environment | Rivers, water, moisture, temperature, sunlight, biomes, seasons, soil cycle, 7 disturbance types | done |
| C4. Worker + renderer | Fixed-step worker host, packed frames, instanced Three.js world, picking, tracking, overlays | done |
| C5. Product UI | Observatory dashboards, species, lineage, genetics, events, inspector, laboratory, dialogs | done |
| C6. Persistence & replay | Versioned validated snapshots in IndexedDB, migration, experiment protocols, deterministic replay | done |
| D. Validation | 50 Vitest tests; multi-seed soak runs | done |
| E. Product verification | Playwright journeys against the production build; console-error check; visual review | done |

## Definition of done

- [x] Complete runnable application (`npm run dev`, `npm run build && npm run preview`)
- [x] Operational 3D ecosystem (terrain, water, rivers, instanced organisms, seasons)
- [x] Producer, herbivore and predator systems
- [x] Energy and resource accounting (ledger identity asserted in tests)
- [x] Reproduction and inheritance (sexual crossover / clonal seeding)
- [x] Mutation and natural selection (traits shift under ecological pressure)
- [x] Species differentiation (2-means bimodality splits, reproductive isolation)
- [x] Population growth and decline (booms, crashes, predator–prey oscillations)
- [x] Extinction (exact counters, logged with cause)
- [x] Environmental interactions (temperature, water, moisture, nutrients, sunlight, biomes, events)
- [x] Individual organism inspection (genome vs species mean, vitals, ancestry, tracking)
- [x] Species and lineage inspection (profiles, phylogeny)
- [x] Statistical dashboards with documented definitions
- [x] User-controlled environmental experiments with history
- [x] Reliable save/load (validated, migrated, hash-identical restore)
- [x] Deterministic simulation tests
- [x] Browser interaction tests
- [x] Successful production build
- [x] Updated technical documentation

## Calibration notes (from soak runs)

Tuning used `scripts/soak.ts` across seeds `biosphere-zero`, `alpha` and `beta`, with
and without natural events. Mechanisms that turned out to be necessary for persistent
coexistence, each with an ecological rationale:

* **Crop grazing** (plants keep a reserve) instead of uprooting: otherwise herbivores
  exhaust producers.
* **Fordable rivers**: one-cell channels otherwise split populations and stall mating.
* **Fixed per-individual upkeep + size-dependent digestion (Jarman–Bell) + predator
  preference for small/weak prey**: without them herbivores evolve to minimum size and
  starve predators.
* **Predator satiation (handling time), type-III response, interference and territorial
  contests**: without them predators overshoot and drive prey extinct.
* **Stalking (predator camouflage), pounce, prey scent, long-range mating calls**:
  without them predators are too inefficient to persist at low density.
* **Bimodality test for speciation**: per-birth outlier tests produced hundreds of
  spurious species; the 2-means test splits only genuinely diverged clusters.

Typical outcomes at default settings: producers ≈ 5–6k, herbivores 300–2000, predators
5–60, with multi-year oscillations; natural disturbances cause bottlenecks; predators
persist beyond 14 simulated years on most seeds tested, but can go extinct in some runs
(e.g. after a prey crash). That outcome is allowed by design and can be countered from
the Laboratory.

## Performance

Measured in Node, 96×96 world: 1–3 ms per tick at ~6k producers + ~500 animals,
5–10 ms per tick near 2.5k animals. The worker's 30 ms budget and backlog dropping keep
the UI responsive. The browser reports the measured rate in the top bar.

## Known limitations

* The world is a 2.5D height field; organisms do not climb or swim in 3D.
* Body size is fixed from birth (no ontogenetic growth).
* Soil nutrients are a regenerating pool, not mass-conserving.
* Individual ancestry is kept only for living organisms (dead ancestors are not stored,
  to bound memory); species-level phylogeny is kept in full up to 1500 records, then
  the oldest extinct leaf species are pruned.
* The determinism guarantee holds within one JavaScript engine; cross-engine bit
  equality of `Math.exp`/`Math.sin` is not guaranteed by the language.
* Speciation at default mutation rates is slow (a few events per decade); raising the
  mutation rate in the Laboratory accelerates it.
