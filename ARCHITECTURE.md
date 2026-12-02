# BIOSPHERE ZERO — Architecture

## 1. Layers and boundaries

```
┌──────────────────────── main thread ────────────────────────┐   ┌──────── Web Worker ────────┐
│ React UI (components/, panels/)                             │   │ workers/sim.worker.ts      │
│   │ useSyncExternalStore                                    │   │   owns one Simulation      │
│ workers/client.ts  ◄── stats / status / detail (≈2 Hz) ─────┼───┤   fixed-step scheduler     │
│   │ raw frame callbacks (≈30 Hz, transferable buffers)      │   │   frame packing            │
│ renderer/ (Three.js) — presentation only                    │   │                            │
│ persistence/ (IndexedDB)  ◄── snapshots on request ─────────┼───┤ simulation/ (pure TS,      │
│ analytics/ (derived chart series, no simulation state)      │   │   no DOM, no Math.random)  │
└─────────────────────────────────────────────────────────────┘   └────────────────────────────┘
```

* **`src/simulation`** is a pure, deterministic library. It never touches the DOM,
  wall-clock time or `Math.random`. It runs identically in the worker, in Vitest and in
  the `scripts/soak.ts` CLI.
* **`src/workers`** hosts the engine off the UI thread and defines the typed message
  protocol (`protocol.ts`). Commands flow in (`ToWorker`), observations flow out
  (`FromWorker`). The UI never mutates simulation state directly.
* **`src/renderer`** turns packed frames into Three.js instanced meshes. Animal motion is
  exponentially smoothed for display only; the frame rate cannot influence outcomes.
* **`src/persistence`** validates, migrates and stores snapshots and experiment protocols.
* **`src/analytics`** derives chart series from the sampled history (rates per simulated
  day, Shannon index, lineage ordering).

## 2. Simulation modules

| Module | Responsibility |
|---|---|
| `core/rng.ts` | sfc32 PRNG with 128-bit serialisable state; cyrb128 seeding; forks for world-gen streams |
| `core/constants.ts` | time base (10 ticks/day, 80 days/year) and every tunable ecological constant (`P`) |
| `core/types.ts` | explicit data model: `WorldConfig`, `LabParams`, `Organism`, `SpeciesRecord`, `EnvEvent`, `StatsSample`, `SimSnapshot`, `Intervention` |
| `core/simulation.ts` | the `Simulation` class: owns state, defines the update order, births/deaths, census, sampling, snapshots, hashing |
| `core/interventions.ts` | validation (`sanitizeIntervention`) and application of user experiments |
| `environment/noise.ts`, `environment/world.ts` | terrain generation, rivers, climate (temperature, sunlight, moisture, water), biomes, soil processes |
| `organisms/factory.ts` | construction of organisms, founder lineages, standing variation |
| `evolution/genome.ts` | gene registry, expression (genotype → phenotype), mutation, crossover, genetic distance |
| `evolution/species.ts` | species registry, 2-means split detection, hybrid classification, naming, pruning |
| `ecology/producers.ts` | photosynthesis, respiration, nutrient uptake, seed dispersal |
| `behavior/animals.ts` | perception, utility-based decisions, movement, grazing, predation, mating, physiology |
| `ecology/census.ts` | statistics samples with documented definitions |
| `events/events.ts` | natural & user-triggered disturbances, climate modifiers, fire and disease effects |
| `spatial/grid.ts` | allocation-free uniform-grid spatial hash with deterministic query order |

Dependency direction is strictly downward: `core/simulation.ts` imports subsystems;
subsystems import only `core/constants`, `core/types`, `core/math`, `core/rng` at runtime
and refer to `Simulation` via `import type` (erased at compile time), so there are no
runtime cycles.

## 3. State model

All state that influences the future lives in `Simulation` and is captured by
`snapshot()`:

* tick, RNG state, id counters (organisms, species, events, intervention sequence)
* `LabParams` (experiment parameters)
* environment arrays: elevation, base fertility, river mask (static); moisture,
  nutrients, detritus, water boost (dynamic); temperature, sunlight, water distance,
  water mask, biome, water level, rain factor (derived but stored so restore is exact)
* every living organism (genome as numbers; phenotype is re-derived by `express()`)
* species records (incl. extinct ones, bounded), active & recent events, log, history,
  intervention records, energy ledger, counters

`hash()` fingerprints the future-relevant subset (FNV-1a over float64 bits). Equal hashes
are the acceptance criterion for determinism, save/load and replay tests.

## 4. Update order (one tick)

1. Apply interventions due this tick (replay schedule, then pending user commands); each
   is recorded with `{tick, seq, command}`.
2. Rebuild spatial index; events: natural spawning (daily), fire / disease effects,
   retirement.
3. Climate refresh (daily): water level & mask, distance-to-water, temperature,
   sunlight, moisture relaxation, biomes.
4. Producers (id order).
5. Rebuild spatial index; animals (id order): decide (every 3 ticks, staggered, or when
   the target is lost) → act → physiology.
6. Commit newborns (they act from the next tick); compact the dead.
7. Soil: decomposition, nutrient return, weathering, water evaporation.
8. `tick++`; daily census (centroids; speciation test every 10 days; radiation detection;
   pruning); statistics sampling.

Interactions are resolved sequentially in ascending id order, so a prey killed by an
earlier predator is simply absent for later actors — no double consumption is possible.

## 5. Worker scheduling & graceful degradation

The worker accumulates *tick debt* = elapsed real time × 20 ticks/s × speed and runs
ticks inside a 30 ms budget per slice. If the backlog exceeds half a second of ticks it is
dropped and the UI reports the measured rate ("capped"). Speed therefore never changes
results, only how quickly simulation time advances. Population is bounded by
`config.maxAnimals` (births are refused at the cap) and producers by one per cell.

## 6. Rendering

* Terrain: one vertex per cell, flat-shaded, vertex colours by biome / overlay.
* Water: a second grid whose vertices sit at the lake surface where submerged (rivers sit
  just above the bed) and below the terrain elsewhere; transparency by depth.
* Organisms: three `InstancedMesh`es (procedural plant, herbivore and predator
  geometry). Per-instance scale encodes body size and speed (elongation); colour encodes
  the pigment gene, camouflage (desaturation) and aggression (predators).
* Picking: raycast animals → plants → terrain; a click (not a drag) selects or applies the
  active lab tool. Selected organisms get a ring + beam and can be tracked by the camera.

## 7. Persistence

IndexedDB (`idb`) with stores `slotMeta`, `slotData`, `experiments`. Snapshots are
validated on save and on load (`validateSnapshot`), migrated from older format versions
(`MIGRATIONS`), and capped at 12 slots. Experiment protocols (`config + interventions +
untilTick + finalHash`) can be exported/imported as JSON and replayed deterministically.
