# BIOSPHERE ZERO

A persistent, deterministic artificial-life laboratory. Producers, herbivores and
predators with 15-gene genomes live, compete, mate, mutate and die in a procedurally
generated 3D world with seasons, rivers, lakes, soil and disturbances. Populations,
species and lineages emerge from the rules; you observe, intervene and replay
experiments.

## Run

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # type-check + production build to dist/
npm run preview    # serve the production build
```

## Test

```bash
npm test                         # Vitest: determinism, genetics, ecology, statistics, persistence, interventions
npm run e2e                      # Playwright browser journeys (builds and serves on :4173)
npx tsx scripts/soak.ts 12 alpha # headless 12-year ecological soak for seed "alpha"
```

## Using the laboratory

* **Run / pause** (Space), **+1 day**, speed 0.25×–32× (1× = 20 ticks/s). The top bar
  shows the measured tick rate; if the engine cannot keep up it reports "capped".
* **Camera:** drag to orbit, right-drag to pan, scroll to zoom. Click an animal or plant
  to inspect its genome and state, click terrain to read local conditions, *Track with
  camera* to follow an individual.
* **Overlays:** biomes, temperature, soil moisture, nutrients, animal density.
* **Observatory / Species / Lineage / Genetics / Events** tabs: population, births,
  deaths, biomass, richness, predator:prey, environment, causes of death, species
  profiles, phylogeny, trait trajectories, event and intervention history.
* **Laboratory:** global sliders (temperature, water level, vegetation growth, soil
  nutrients, mutation rate, reproductive cost, disturbance frequency), map tools (add or
  drain water, fertilise or deplete soil, plant or clear vegetation, ignite wildfire,
  seed blight, cull), organism introduction (presets or cloning a species), global
  events, and the experiment record (reproduce from seed, save, export or import).
* **Save / Load:** up to 12 validated snapshot slots in IndexedDB.

## Documentation

* [ARCHITECTURE.md](ARCHITECTURE.md): modules, state model, update order, worker and rendering design
* [SIMULATION_RULES.md](SIMULATION_RULES.md): every biological and environmental rule and statistic definition
* [TEST_STRATEGY.md](TEST_STRATEGY.md): requirement-to-test map
* [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md): plan, checklist, verification results and known limitations
