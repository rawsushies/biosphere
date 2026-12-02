# BIOSPHERE ZERO — Simulation Rules

All mechanics are scientifically *inspired* abstractions, not validated biology.
Constants live in `src/simulation/core/constants.ts` (`P`) unless stated otherwise.

## 1. Time

* 1 tick = fixed step. 10 ticks = 1 day, 20 days = 1 season, 80 days = 1 year (800 ticks).
* Seasons: spring, summer, autumn, winter. Temperature anomaly = `sin(2π(phase − 1/8))`.
* 1× speed = 20 ticks per real second (one year ≈ 40 s). Speed affects only wall-clock pacing.

## 2. World

* **Terrain:** fractal gradient noise + ridged noise, radial ocean falloff, normalised to [0,1].
* **Rivers:** ~size/7 sources between sea level +0.22 and +0.5 follow 4-connected steepest
  descent to the sea; small sills are eroded, closed basins end the river.
* **Water:** a cell is water if `elevation < waterLevel + waterBoost` (lakes/sea) or it is a
  river channel and the seasonal rain factor ≥ 0.3 (rivers run dry in severe drought).
  `waterLevel = seaLevel + lab.waterLevelOffset + event offsets`. River cells are fordable;
  lake/sea water blocks movement and drowns animals.
* **Temperature (°C):** `base + lab offset + event offset + 14·(latitude − 0.5) − 18·(height above water) + seasonality·season` (halved over water).
* **Sunlight:** latitude and season, reduced with altitude.
* **Moisture:** relaxes daily (25%) toward `0.62·e^(−d/6) + 0.32·rain − 0.3·evap + 0.08`,
  where `d` is the distance to water and `evap` rises with temperature.
* **Biomes:** classified daily from water, altitude, temperature and moisture (deep/shallow
  water, shore, desert, grassland, forest, wetland, tundra, rock, snow). Biomes slow
  movement (rock/snow 0.55×, wetland/river 0.7×, forest 0.9×).
* **Soil:** detritus decomposes at `0.6%/tick × f(temperature) × f(moisture)`; decomposed
  energy leaves the system (ledger: decomposition) and returns `0.02` nutrient per E.
  Weathering restores nutrients toward base fertility × `lab.nutrientAvailability`.

## 3. Genome

15 genes ∈ [0,1] (Float32). 11 fitness traits + 4 neutral markers:

| Gene | Animal expression | Producer expression |
|---|---|---|
| size | body size 0.6–2.0 (herb.), 0.6–2.1 (pred.); mass = size³ | max biomass ∝ size² |
| speed | max speed (efficiency and size reduce it) | seed dispersal 1.5–7 cells |
| vision | perception radius | — |
| metabolism | efficiency: lowers basal cost, lowers top speed | growth efficiency |
| thermalOptimum | −8…38 °C, shifted cooler for large bodies (Bergmann) | −5…38 °C |
| thermalTolerance | ±3…15 °C (costs upkeep) | ±4…16 °C (costs growth) |
| reproduction | litter size, gestation, offspring provisioning | seeding rate & threshold |
| lifespan | 0.8–3.6 yr (herb.), 1–4.2 yr (pred.) (costs upkeep) | 0.8–4.5 yr |
| camouflage | concealment from predators / from prey when stalking | chemical defence |
| aggression | herbivores: defence & bite rate; predators: boldness, prey size limit, success | — |
| storage | max energy multiplier 0.6–1.8 (costs upkeep) | max biomass multiplier |
| hue, pattern, markerA, markerB | neutral (colour, drift, ancestry) | neutral |

**Basal cost** = `(0.04·mass^0.75·(1.25 − 0.55·eff)·upkeep + 0.02) × (0.62 for predators)`,
upkeep = `1 + 0.35·vision + 0.25·tolerance + 0.22·lifespan + 0.2·aggression + 0.12·camouflage + 0.1·(storage−0.6)`.

**Inheritance:** animals — uniform crossover of both parents; producers — clonal.
**Mutation:** each gene independently with p = `0.09 × lab.mutationRate`, Gaussian step
σ = 0.055, reflected at the [0,1] boundaries.

## 4. Producers

Per tick: `growth = 0.055·(0.6+0.8·eff)·sun·thermalFit·waterFit·nutrientFit·traitCost·lab.vegetationGrowth·blight × (E+1)·(1 − E/Emax)`,
bounded by soil nutrients (0.006 nutrient per E). Respiration ∝ biomass, increased by
thermal or drought stress. Death below 0.4 E (cause attributed to the dominant stress), in
water, or past lifespan. Seeding when mature and above a reproduction-gene threshold:
pays 2.6 E (× lab reproduction cost); a seedling of 2.2 E establishes in an empty land
cell within the dispersal radius; overhead and failed seeds become detritus.
One producer per cell.

## 5. Animals

**Perception** (every 3 ticks, staggered by id): visible animals within vision via the
spatial grid (conspecific centroid, nearest threat, best prey, best mate), plants by
nearest-first ring search, water by descending the distance field (remembered up to
2.5× vision), local thermal stress. Mating calls reach 2× vision (4× for predators).
Predators detect prey at `vision × (1 − 0.6·camouflage·(0.35+0.65·cover)) × (1 − 0.35·cover)`;
prey notice predators at `vision × (1 − 0.55·predatorCamouflage·(0.4+0.6·cover))`.

**Utility scoring** (highest wins): Flee, Forage/Hunt, Drink, Mate, Migrate, Rest, Search.
Utilities depend on hunger, thirst, threat proximity, genes (aggression, reproduction
drive, efficiency) and perceived resources. Predators use a type-III response
(`prey²/(prey²+16)`) and territorial damping (`1/(1+0.6·rivals)`); visible rivals also
cost energy (contests). Herbivores relay alarm: a fleeing herd-mate reveals its pursuer.

**Movement cost** = `0.8·mass^0.75·distance²` per tick. Water blocks; rivers are fordable.

**Grazing:** bite = min(plant E − reserve, `1.15·mass^0.75·(1−0.55·defence)·(1+0.25·aggr)`,
gut room). Reserve = max(1, 25% of plant E) — grazers crop, plants regrow.
Assimilation = `0.62·(0.75+0.25·size)` (≤0.85); the rest is detritus. Defence imposes a
detox cost.

**Predation:** prey must be ≤ `predSize·(0.85+0.6·aggr)`. Success =
`clamp(0.06 + 0.16·min(2,speedRatio) + 0.2·min(1.8,sizeRatio) + 0.15·aggr − 0.25·preyAggr + 0.2·(1−preyHealth))`,
divided by `1 + 0.35·rivals` near the prey. Each attack costs 2× basal. A kill transfers
`min(carcass, room/0.85)` at 85% assimilation; waste and remains become detritus. The
predator then rests for `20 + 0.8·intake` ticks (handling). Failed attacks may injure the
predator in proportion to prey aggression and size.

**Mating:** initiator must be mature, recovered, healthy, hydrated and able to pay 55% of
each child's cost while keeping a 22% reserve; the partner must be receptive and able to
pay 45%. Individual genetic distance must be ≤ 0.12 (reproductive isolation). Child cost =
starting energy + body structure (6 E per unit mass), × lab reproduction cost (excess is
heat; a subsidy below 1× is recorded as introduced energy). Litter shrinks if parents
cannot afford it, and births stop at `maxAnimals`.

**Physiology:** basal cost (×0.65 at rest), thermal stress (cost ×(1+0.12·dev), health
−0.0006·dev), thirst (faster when hot and for small bodies), dehydration and drowning
damage, slow regeneration when comfortable. Death: energy ≤ 0 (starvation), health ≤ 0
(last damage source), age > lifespan.

## 6. Species

* Offspring join the initiating parent's species; hybrids join the nearer centroid.
* Every 10 days each species with ≥12 members is clustered by deterministic 2-means. A
  split occurs when centroid distance ≥ 0.06, distance ≥ 1.2 × mean within-cluster
  spread (bimodality, not mere variance), and the minority has ≥ 6 members. The minority
  becomes a daughter species (parent recorded) — cladogenesis.
* Extinction: when the exact population counter reaches 0. Adaptive radiation is logged
  when ≥3 daughter species of one parent arise within a year. Bottlenecks are logged when
  a trophic level falls below 25% of its recent peak.

## 7. Events

Natural events roll once per day (× lab frequency) when enabled; user events via the Lab.
Envelope ramps in/out over 15% of the duration. Drought (water −0.05, rain −75%, +2 °C),
flood (water +0.06, rain +150%), heatwave (+8 °C), cold snap (−9 °C), wildfire (expanding
front burns plants with probability rising with dryness; damages animals), blight (−75%
producer growth regionally), epidemic (density-dependent health loss in the most abundant
animal species).

## 8. Statistics (definitions)

Sampled every `statsInterval` ticks (10, doubling when history is compacted; history ≤
1200 samples, merged pairwise so counters stay exact).

* population — living organisms of the kind at the sample tick.
* species — extant species with population > 0.
* births / deaths — exact counts since the previous sample; charts show them per simulated day.
* biomass — Σ(stored energy + body structure).
* mean age at death — over individuals that died in the interval (tile: last simulated year, death-weighted).
* genetic variation — mean over the 11 trait genes of the population standard deviation.
* trait means — mean expressed phenotype.
* predator:prey — predators / herbivores (undefined with no herbivores).
* Shannon H′ — over exact species populations.
* environment — land-cell means of temperature, moisture, nutrients; water cover fraction.

## 9. Energy accounting

`Σ(organism energy + structure) + Σ detritus` changes only by:
`+ photosynthesis − respiration (basal, movement, attacks, contests, detox, reproductive overhead) − decomposition + introduced − removed`.
This identity is asserted in tests to 1e-6 relative error.
