// PlanetForge/js/catalog.js
// PlanetForge V2 Catalog, Map Sizes, Milestones, Endless Scaling, Dual Lookup & Base64 utilities.

export const MAX_TIER = 3;

export const DEFAULT_FAVORITE_MACHINES = [
    "drill_mk1",
    "conveyor_mk1",
    "smelter",
    "storage_mk1",
    "splitter"
];

export const PLANET_CATALOG = [
    { id: "home", name: "Terra Prime", isHome: true },
    { id: "planet_1", name: "Aurelia-IV", isHome: false },
    { id: "planet_2", name: "Vespera-IX", isHome: false },
    { id: "planet_3", name: "Kalypso-II", isHome: false }
];

export const MAP_SIZES = {
    small: {
        id: "small",
        label: "Small (200x200)",
        width: 200,
        height: 200,
        mineCount: 18,
        minSpacing: 18
    },
    medium: {
        id: "medium",
        label: "Medium (500x500)",
        width: 500,
        height: 500,
        mineCount: 30,
        minSpacing: 36
    },
    large: {
        id: "large",
        label: "Large (2000x2000)",
        width: 2000,
        height: 2000,
        mineCount: 54,
        minSpacing: 110
    }
};

export function getMapSizeConfig(mapSizeId) {
    if (typeof mapSizeId === "string" && Object.prototype.hasOwnProperty.call(MAP_SIZES, mapSizeId)) {
        return MAP_SIZES[mapSizeId];
    }
    return MAP_SIZES.small;
}

export const MILESTONES = [
    {
        id: "m1_1",
        tier: 1,
        stageIndex: 0,
        name: "1.1 Basic Automation",
        description: "Unlock the 2x2 Constructor for automated component fabrication.",
        required: { iron_plate: 20, iron_rod: 15, copper_wire: 20 },
        unlocks: ["constructor"],
        nextTier: 1
    },
    {
        id: "m1_2",
        tier: 1,
        stageIndex: 1,
        name: "1.2 Concrete Foundations",
        description: "Establish reinforced concrete and power cable production.",
        required: { iron_plate: 40, concrete: 20, cable: 15 },
        unlocks: ["concrete_pad"],
        nextTier: 1
    },
    {
        id: "m1_3",
        tier: 1,
        stageIndex: 2,
        name: "1.3 Logistics Mk2",
        description: "Advance to Tier 2 and unlock Mk2 Belts (5/s), Mk2 Drills, and Mk2 Storage.",
        required: { iron_plate: 75, concrete: 35, cable: 30 },
        unlocks: ["conveyor_mk2", "drill_mk2", "storage_mk2", "tier_2"],
        nextTier: 2
    },
    {
        id: "m2_1",
        tier: 2,
        stageIndex: 3,
        name: "2.1 Advanced Assembly",
        description: "Unlock the 3x3 2-input Assembler for steel and composite parts.",
        required: { iron_plate: 120, steel_ingot: 30, reinforced_plate: 15 },
        unlocks: ["assembler"],
        nextTier: 2
    },
    {
        id: "m2_2",
        tier: 2,
        stageIndex: 4,
        name: "2.2 Rotor & Frame Works",
        description: "Scale up mechanical rotors and modular structural frames.",
        required: { iron_plate: 180, rotor: 20, modular_frame: 15 },
        unlocks: ["stator"],
        nextTier: 2
    },
    {
        id: "m2_3",
        tier: 2,
        stageIndex: 5,
        name: "2.3 Logistics Mk3",
        description: "Advance to Tier 3 and unlock Mk3 Belts (10/s), Mk3 Drills, and Mk3 Storage.",
        required: { iron_plate: 260, circuit_board: 25, stator: 20 },
        unlocks: ["conveyor_mk3", "drill_mk3", "storage_mk3", "tier_3"],
        nextTier: 3
    },
    {
        id: "m3_1",
        tier: 3,
        stageIndex: 6,
        name: "3.1 Titanium Refining",
        description: "Process Caterium-Titanium veins into high-conductivity Quickwire.",
        required: { iron_plate: 360, titanium_ingot: 25, quickwire: 40 },
        unlocks: ["titanium_grid"],
        nextTier: 3
    },
    {
        id: "m3_2",
        tier: 3,
        stageIndex: 7,
        name: "3.2 Heavy Manufacturing",
        description: "Unlock the 4x4 4-input Manufacturer for orbital-grade systems.",
        required: { iron_plate: 480, heavy_modular_frame: 15, motor: 15 },
        unlocks: ["manufacturer"],
        nextTier: 3
    },
    {
        id: "m3_3",
        tier: 3,
        stageIndex: 8,
        name: "3.3 Orbital Readiness",
        description: "Finalize flight computers and motors to unlock the Final Project Goal.",
        required: { iron_plate: 600, computer: 20, motor: 20 },
        unlocks: ["final_goal"],
        nextTier: 3
    }
];

export const FINAL_GOAL = {
    id: "final_goal",
    tier: 3,
    stageIndex: 9,
    name: "Final Project Goal: Orbital Launch",
    description: "Deliver the Orbital Project Core payload to complete the campaign and unlock Endless Waves.",
    required: {
        iron_plate: 750,
        concrete: 250,
        heavy_modular_frame: 45,
        computer: 45,
        orbital_core: 15
    }
};

export function getEndlessWaveGoal(wave) {
    const w = Math.max(1, Math.trunc(Number(wave) || 1));
    const scale = Math.pow(1.45, w);
    const base = FINAL_GOAL.required;
    return {
        iron_plate: Math.round(base.iron_plate * scale),
        concrete: Math.round(base.concrete * scale),
        heavy_modular_frame: Math.round(base.heavy_modular_frame * scale),
        computer: Math.round(base.computer * scale),
        orbital_core: Math.round(base.orbital_core * scale)
    };
}

export function createDualLookup(entries, keyFn) {
    const obj = {};
    const map = new Map();
    if (Array.isArray(entries)) {
        for (let i = 0; i < entries.length; i++) {
            const entry = entries[i];
            const key = keyFn(entry, i);
            obj[key] = entry;
            map.set(key, entry);
        }
    }

    function resolveKey(k) {
        if (map.has(k)) return k;
        if (typeof k === "string") {
            const num = Number(k);
            if (!Number.isNaN(num) && map.has(num)) return num;
        } else if (typeof k === "number") {
            const str = String(k);
            if (map.has(str)) return str;
        }
        return undefined;
    }

    Object.defineProperties(obj, {
        size: {
            enumerable: false,
            get() {
                return map.size;
            }
        },
        get: {
            enumerable: false,
            value(k) {
                const rk = resolveKey(k);
                return rk !== undefined ? map.get(rk) : undefined;
            }
        },
        has: {
            enumerable: false,
            value(k) {
                return resolveKey(k) !== undefined;
            }
        },
        keys: {
            enumerable: false,
            value() {
                return map.keys();
            }
        },
        values: {
            enumerable: false,
            value() {
                return map.values();
            }
        },
        entries: {
            enumerable: false,
            value() {
                return map.entries();
            }
        },
        [Symbol.iterator]: {
            enumerable: false,
            value() {
                return map.entries();
            }
        }
    });

    return obj;
}

export const DEFAULT_CATALOG = {
    catalogVersion: 2,
    maxTier: MAX_TIER,
    mapSizes: MAP_SIZES,
    biomes: [
        { id: "meadow_flats", name: "Verdant Landing Flats", tier: 1, colorHex: "#1f3b2c", moveSpeedMul: 1.00 },
        { id: "crimson_dunes", name: "Rust & Silica Dunes", tier: 2, colorHex: "#5c2b23", moveSpeedMul: 0.95 },
        { id: "basalt_crags", name: "Basalt Crags", tier: 3, colorHex: "#2d333d", moveSpeedMul: 0.90 },
        { id: "crystal_tundra", name: "Luminescent Crystal Ridge", tier: 4, colorHex: "#1e2d4a", moveSpeedMul: 0.88 }
    ],
    ores: [
        {
            id: "iron_ore",
            name: "Iron Ore",
            tier: 1,
            requiredDrillTier: 1,
            biomeId: "meadow_flats",
            colorHex: "#8ca0b3",
            secondaryBiomeIds: ["crimson_dunes"]
        },
        {
            id: "copper_ore",
            name: "Copper Ore",
            tier: 1,
            requiredDrillTier: 1,
            biomeId: "meadow_flats",
            colorHex: "#d97745",
            secondaryBiomeIds: ["crimson_dunes"]
        },
        {
            id: "limestone",
            name: "Limestone",
            tier: 1,
            requiredDrillTier: 1,
            biomeId: "meadow_flats",
            colorHex: "#d6d3c9",
            secondaryBiomeIds: ["crimson_dunes", "basalt_crags"]
        },
        {
            id: "coal",
            name: "Coal",
            tier: 2,
            requiredDrillTier: 2,
            biomeId: "crimson_dunes",
            colorHex: "#334155",
            secondaryBiomeIds: ["basalt_crags"]
        },
        {
            id: "quartz_ore",
            name: "Raw Quartz",
            tier: 2,
            requiredDrillTier: 2,
            biomeId: "basalt_crags",
            colorHex: "#e2e8f0",
            secondaryBiomeIds: ["crimson_dunes"]
        },
        {
            id: "titanium_ore",
            name: "Caterium-Titanium",
            tier: 3,
            requiredDrillTier: 3,
            biomeId: "crystal_tundra",
            colorHex: "#7dd3fc",
            secondaryBiomeIds: ["basalt_crags"]
        },
        {
            id: "sulfur_ore",
            name: "Sulfur Ore",
            tier: 1,
            requiredDrillTier: 1,
            biomeId: "crimson_dunes",
            colorHex: "#eab308",
            secondaryBiomeIds: ["meadow_flats", "basalt_crags"]
        }
    ],
    items: [
        { id: "iron_ore", name: "Iron Ore", tier: 1, isRawOre: true, colorHex: "#8ca0b3" },
        { id: "copper_ore", name: "Copper Ore", tier: 1, isRawOre: true, colorHex: "#d97745" },
        { id: "limestone", name: "Limestone", tier: 1, isRawOre: true, colorHex: "#d6d3c9" },
        { id: "coal", name: "Coal", tier: 2, isRawOre: true, colorHex: "#334155" },
        { id: "quartz_ore", name: "Raw Quartz", tier: 2, isRawOre: true, colorHex: "#e2e8f0" },
        { id: "titanium_ore", name: "Caterium-Titanium", tier: 3, isRawOre: true, colorHex: "#7dd3fc" },
        { id: "sulfur_ore", name: "Sulfur Ore", tier: 1, isRawOre: true, colorHex: "#eab308" },
        { id: "gunpowder", name: "Schwarzpulver", tier: 1, isRawOre: false, colorHex: "#52525b" },
        { id: "tnt", name: "TNT", tier: 1, isRawOre: false, colorHex: "#ef4444" },

        { id: "iron_ingot", name: "Iron Ingot", tier: 1, isRawOre: false, colorHex: "#b8c7d9" },
        { id: "copper_ingot", name: "Copper Ingot", tier: 1, isRawOre: false, colorHex: "#e88c5d" },
        { id: "iron_plate", name: "Iron Plate", tier: 1, isRawOre: false, colorHex: "#94a3b8" },
        { id: "iron_rod", name: "Iron Rod", tier: 1, isRawOre: false, colorHex: "#cbd5e1" },
        { id: "screws", name: "Screws", tier: 1, isRawOre: false, colorHex: "#64748b" },
        { id: "copper_wire", name: "Copper Wire", tier: 1, isRawOre: false, colorHex: "#f59e0b" },
        { id: "cable", name: "Cable", tier: 1, isRawOre: false, colorHex: "#d97706" },
        { id: "concrete", name: "Concrete", tier: 1, isRawOre: false, colorHex: "#a8a29e" },

        { id: "steel_ingot", name: "Steel Ingot", tier: 2, isRawOre: false, colorHex: "#475569" },
        { id: "reinforced_plate", name: "Reinforced Plate", tier: 2, isRawOre: false, colorHex: "#38bdf8" },
        { id: "rotor", name: "Rotor", tier: 2, isRawOre: false, colorHex: "#fbbf24" },
        { id: "quartz_crystal", name: "Quartz Crystal", tier: 2, isRawOre: false, colorHex: "#f0abfc" },
        { id: "modular_frame", name: "Modular Frame", tier: 2, isRawOre: false, colorHex: "#60a5fa" },
        { id: "stator", name: "Stator", tier: 2, isRawOre: false, colorHex: "#f97316" },
        { id: "circuit_board", name: "Circuit Board", tier: 2, isRawOre: false, colorHex: "#34d399" },

        { id: "titanium_ingot", name: "Titanium Ingot", tier: 3, isRawOre: false, colorHex: "#7dd3fc" },
        { id: "quickwire", name: "Quickwire", tier: 3, isRawOre: false, colorHex: "#fde047" },
        { id: "heavy_modular_frame", name: "Heavy Modular Frame", tier: 3, isRawOre: false, colorHex: "#818cf8" },
        { id: "motor", name: "Motor", tier: 3, isRawOre: false, colorHex: "#fb923c" },
        { id: "computer", name: "Computer", tier: 3, isRawOre: false, colorHex: "#2dd4bf" },
        { id: "orbital_core", name: "Orbital Project Core", tier: 3, isRawOre: false, colorHex: "#c084fc" }
    ],
    machines: [
        {
            id: "conveyor_mk1",
            name: "Conveyor Belt Mk1",
            category: "Transport",
            requiredMachineTier: 1,
            unlockedByMilestone: null,
            baseCycleMs: 500,
            footprintW: 1,
            footprintH: 1,
            inputCount: 1,
            buildCost: { iron_plate: 1 },
            colorHex: "#64748b"
        },
        {
            id: "conveyor_mk2",
            name: "Conveyor Belt Mk2",
            category: "Transport",
            requiredMachineTier: 2,
            unlockedByMilestone: "m1_3",
            baseCycleMs: 200,
            footprintW: 1,
            footprintH: 1,
            inputCount: 1,
            buildCost: { reinforced_plate: 1 },
            colorHex: "#38bdf8"
        },
        {
            id: "conveyor_mk3",
            name: "Conveyor Belt Mk3",
            category: "Transport",
            requiredMachineTier: 3,
            unlockedByMilestone: "m2_3",
            baseCycleMs: 100,
            footprintW: 1,
            footprintH: 1,
            inputCount: 1,
            buildCost: { steel_ingot: 1, circuit_board: 1 },
            colorHex: "#a855f7"
        },
        {
            id: "splitter",
            name: "Splitter",
            category: "Transport",
            tier: 1,
            requiredMachineTier: 1,
            unlockedByMilestone: null,
            baseCycleMs: 250,
            footprintW: 1,
            footprintH: 1,
            inputCount: 1,
            storageCapacity: 2,
            buildCost: { iron_plate: 4, iron_rod: 2 },
            colorHex: "#38bdf8"
        },
        {
            id: "merger",
            name: "Merger",
            category: "Transport",
            tier: 1,
            requiredMachineTier: 1,
            unlockedByMilestone: null,
            baseCycleMs: 250,
            footprintW: 1,
            footprintH: 1,
            inputCount: 3,
            storageCapacity: 3,
            buildCost: { iron_plate: 4, iron_rod: 2 },
            colorHex: "#0ea5e9"
        },
        {
            id: "drill_mk1",
            name: "Mining Drill Mk1",
            category: "Extractor",
            requiredMachineTier: 1,
            unlockedByMilestone: null,
            baseCycleMs: 1000,
            maxOreTier: 1,
            footprintW: 1,
            footprintH: 1,
            inputCount: 0,
            buildCost: { iron_plate: 4, iron_rod: 2 },
            colorHex: "#eab308"
        },
        {
            id: "drill_mk2",
            name: "Mining Drill Mk2",
            category: "Extractor",
            requiredMachineTier: 2,
            unlockedByMilestone: "m1_3",
            baseCycleMs: 500,
            maxOreTier: 2,
            footprintW: 1,
            footprintH: 1,
            inputCount: 0,
            buildCost: { reinforced_plate: 4, rotor: 2, cable: 4 },
            colorHex: "#f59e0b"
        },
        {
            id: "drill_mk3",
            name: "Mining Drill Mk3",
            category: "Extractor",
            requiredMachineTier: 3,
            unlockedByMilestone: "m2_3",
            baseCycleMs: 250,
            maxOreTier: 3,
            footprintW: 1,
            footprintH: 1,
            inputCount: 0,
            buildCost: { modular_frame: 4, circuit_board: 4, stator: 4 },
            colorHex: "#f97316"
        },
        {
            id: "workbench",
            name: "Field Workbench",
            category: "Workbench",
            requiredMachineTier: 1,
            unlockedByMilestone: null,
            baseCycleMs: 1000,
            footprintW: 1,
            footprintH: 1,
            inputCount: 0,
            buildCost: { iron_ore: 4 },
            colorHex: "#14b8a6"
        },
        {
            id: "smelter",
            name: "Smelter",
            category: "Processor",
            requiredMachineTier: 1,
            unlockedByMilestone: null,
            baseCycleMs: 1500,
            footprintW: 2,
            footprintH: 2,
            inputCount: 1,
            buildCost: { iron_rod: 5, copper_wire: 6 },
            colorHex: "#ef4444"
        },
        {
            id: "constructor",
            name: "Constructor",
            category: "Processor",
            requiredMachineTier: 1,
            unlockedByMilestone: "m1_1",
            baseCycleMs: 1600,
            footprintW: 2,
            footprintH: 2,
            inputCount: 1,
            buildCost: { iron_plate: 6, copper_wire: 6 },
            colorHex: "#3b82f6"
        },
        {
            id: "assembler",
            name: "Assembler",
            category: "Processor",
            requiredMachineTier: 2,
            unlockedByMilestone: "m2_1",
            baseCycleMs: 2400,
            footprintW: 3,
            footprintH: 3,
            inputCount: 2,
            buildCost: { iron_plate: 10, iron_rod: 8, cable: 8 },
            colorHex: "#10b981"
        },
        {
            id: "manufacturer",
            name: "Manufacturer",
            category: "Processor",
            tier: 3,
            requiredMachineTier: 3,
            unlockedByMilestone: "m3_2",
            baseCycleMs: 3200,
            footprintW: 4,
            footprintH: 4,
            inputCount: 4,
            storageCapacity: 0,
            buildCost: { modular_frame: 8, circuit_board: 6, stator: 6, cable: 12 },
            colorHex: "#a855f7"
        },
        {
            id: "hub",
            name: "Expedition Hub",
            category: "Hub",
            tier: 1,
            requiredMachineTier: 1,
            unlockedByMilestone: null,
            baseCycleMs: 1000,
            footprintW: 3,
            footprintH: 3,
            inputCount: 0,
            storageCapacity: 200,
            buildCost: {},
            colorHex: "#f59e0b"
        },
        {
            id: "storage_mk1",
            name: "Storage Container Mk1",
            category: "Storage",
            tier: 1,
            requiredMachineTier: 1,
            unlockedByMilestone: null,
            baseCycleMs: 500,
            footprintW: 1,
            footprintH: 1,
            inputCount: 1,
            storageCapacity: 40,
            buildCost: { iron_plate: 6, iron_rod: 4 },
            colorHex: "#0ea5e9"
        },
        {
            id: "storage_mk2",
            name: "Storage Container Mk2",
            category: "Storage",
            tier: 2,
            requiredMachineTier: 2,
            unlockedByMilestone: "m1_3",
            baseCycleMs: 250,
            footprintW: 2,
            footprintH: 2,
            inputCount: 1,
            storageCapacity: 160,
            buildCost: { reinforced_plate: 6, steel_ingot: 6, iron_plate: 12 },
            colorHex: "#0284c7"
        },
        {
            id: "storage_mk3",
            name: "Storage Container Mk3",
            category: "Storage",
            tier: 3,
            requiredMachineTier: 3,
            unlockedByMilestone: "m2_3",
            baseCycleMs: 125,
            footprintW: 3,
            footprintH: 3,
            inputCount: 1,
            storageCapacity: 500,
            buildCost: { modular_frame: 6, steel_ingot: 12, circuit_board: 4 },
            colorHex: "#0369a1"
        },
        {
            id: "rocket_pad",
            name: "Rocket Launchpad",
            category: "Rocket",
            tier: 3,
            requiredMachineTier: 3,
            unlockedByMilestone: "final_goal",
            baseCycleMs: 1000,
            footprintW: 3,
            footprintH: 3,
            inputCount: 0,
            storageCapacity: 0,
            buildCost: { iron_plate: 80, concrete: 50, heavy_modular_frame: 10, computer: 10, motor: 10 },
            colorHex: "#f97316"
        }
    ],
    recipes: [
        // 3 Smelter recipes (1 input)
        {
            id: "smelt_iron",
            machineId: "smelter",
            requiredMachineTier: 1,
            durationMs: 1500,
            inputs: { iron_ore: 2 },
            outputs: { iron_ingot: 2 }
        },
        {
            id: "smelt_copper",
            machineId: "smelter",
            requiredMachineTier: 1,
            durationMs: 1500,
            inputs: { copper_ore: 2 },
            outputs: { copper_ingot: 2 }
        },
        {
            id: "smelt_titanium",
            machineId: "smelter",
            requiredMachineTier: 3,
            durationMs: 2400,
            inputs: { titanium_ore: 2 },
            outputs: { titanium_ingot: 1 }
        },
        // 8 Constructor recipes (1 input)
        {
            id: "make_iron_plate",
            machineId: "constructor",
            requiredMachineTier: 1,
            durationMs: 1500,
            inputs: { iron_ingot: 2 },
            outputs: { iron_plate: 2 }
        },
        {
            id: "make_iron_rod",
            machineId: "constructor",
            requiredMachineTier: 1,
            durationMs: 1500,
            inputs: { iron_ingot: 1 },
            outputs: { iron_rod: 2 }
        },
        {
            id: "make_screws",
            machineId: "constructor",
            requiredMachineTier: 1,
            durationMs: 1200,
            inputs: { iron_rod: 1 },
            outputs: { screws: 4 }
        },
        {
            id: "make_copper_wire",
            machineId: "constructor",
            requiredMachineTier: 1,
            durationMs: 1200,
            inputs: { copper_ingot: 1 },
            outputs: { copper_wire: 3 }
        },
        {
            id: "make_cable",
            machineId: "constructor",
            requiredMachineTier: 1,
            durationMs: 1500,
            inputs: { copper_wire: 2 },
            outputs: { cable: 1 }
        },
        {
            id: "make_concrete",
            machineId: "constructor",
            requiredMachineTier: 1,
            durationMs: 1800,
            inputs: { limestone: 3 },
            outputs: { concrete: 1 }
        },
        {
            id: "make_quartz_crystal",
            machineId: "constructor",
            requiredMachineTier: 2,
            durationMs: 2000,
            inputs: { quartz_ore: 2 },
            outputs: { quartz_crystal: 1 }
        },
        {
            id: "make_quickwire",
            machineId: "constructor",
            requiredMachineTier: 3,
            durationMs: 1800,
            inputs: { titanium_ingot: 1 },
            outputs: { quickwire: 4 }
        },
        {
            id: "make_gunpowder",
            machineId: "constructor",
            requiredMachineTier: 1,
            unlockedByMilestone: null,
            durationMs: 1500,
            inputs: { sulfur_ore: 2 },
            outputs: { gunpowder: 1 },
            name: "Schwarzpulver"
        },
        {
            id: "make_tnt",
            machineId: "assembler",
            requiredMachineTier: 2,
            unlockedByMilestone: "m2_1",
            durationMs: 2000,
            inputs: { gunpowder: 2, iron_plate: 2 },
            outputs: { tnt: 1 },
            name: "TNT"
        },
        // 6 Assembler recipes (2 inputs)
        {
            id: "assemble_steel_ingot",
            machineId: "assembler",
            requiredMachineTier: 2,
            durationMs: 2000,
            inputs: { iron_ore: 2, coal: 2 },
            outputs: { steel_ingot: 2 }
        },
        {
            id: "assemble_reinforced_plate",
            machineId: "assembler",
            requiredMachineTier: 2,
            durationMs: 2400,
            inputs: { iron_plate: 3, screws: 6 },
            outputs: { reinforced_plate: 1 }
        },
        {
            id: "assemble_rotor",
            machineId: "assembler",
            requiredMachineTier: 2,
            durationMs: 2400,
            inputs: { iron_rod: 4, screws: 8 },
            outputs: { rotor: 1 }
        },
        {
            id: "assemble_modular_frame",
            machineId: "assembler",
            requiredMachineTier: 2,
            durationMs: 2800,
            inputs: { reinforced_plate: 2, iron_rod: 4 },
            outputs: { modular_frame: 1 }
        },
        {
            id: "assemble_stator",
            machineId: "assembler",
            requiredMachineTier: 2,
            durationMs: 2800,
            inputs: { steel_ingot: 2, copper_wire: 6 },
            outputs: { stator: 1 }
        },
        {
            id: "assemble_circuit_board",
            machineId: "assembler",
            requiredMachineTier: 2,
            durationMs: 2800,
            inputs: { copper_wire: 4, quartz_crystal: 2 },
            outputs: { circuit_board: 1 }
        },
        // 4 Manufacturer recipes (4 inputs)
        {
            id: "manufacture_heavy_modular_frame",
            machineId: "manufacturer",
            requiredMachineTier: 3,
            durationMs: 3600,
            inputs: { modular_frame: 2, steel_ingot: 4, concrete: 4, screws: 10 },
            outputs: { heavy_modular_frame: 1 }
        },
        {
            id: "manufacture_motor",
            machineId: "manufacturer",
            requiredMachineTier: 3,
            durationMs: 3200,
            inputs: { rotor: 2, stator: 2, cable: 2, quickwire: 4 },
            outputs: { motor: 1 }
        },
        {
            id: "manufacture_computer",
            machineId: "manufacturer",
            requiredMachineTier: 3,
            durationMs: 3600,
            inputs: { circuit_board: 2, cable: 4, quartz_crystal: 2, screws: 8 },
            outputs: { computer: 1 }
        },
        {
            id: "manufacture_orbital_core",
            machineId: "manufacturer",
            requiredMachineTier: 3,
            durationMs: 4200,
            inputs: { heavy_modular_frame: 1, motor: 1, computer: 1, quickwire: 6 },
            outputs: { orbital_core: 1 }
        }
    ],
    manualRecipes: [
        // 3 Pocket recipes (requiresWorkbench: false)
        {
            id: "manual_iron_ingot",
            name: "Smelt Iron Ingot",
            requiresWorkbench: false,
            requiredTier: 1,
            inputs: { iron_ore: 1 },
            outputs: { iron_ingot: 1 }
        },
        {
            id: "manual_copper_ingot",
            name: "Smelt Copper Ingot",
            requiresWorkbench: false,
            requiredTier: 1,
            inputs: { copper_ore: 1 },
            outputs: { copper_ingot: 1 }
        },
        {
            id: "manual_iron_plate",
            name: "Hammer Iron Plate",
            requiresWorkbench: false,
            requiredTier: 1,
            inputs: { iron_ingot: 2 },
            outputs: { iron_plate: 1 }
        },
        // 18 Workbench recipes (requiresWorkbench: true)
        {
            id: "manual_iron_rod",
            name: "Craft Iron Rod",
            requiresWorkbench: true,
            requiredTier: 1,
            inputs: { iron_ingot: 1 },
            outputs: { iron_rod: 2 }
        },
        {
            id: "manual_screws",
            name: "Craft Screws",
            requiresWorkbench: true,
            requiredTier: 1,
            inputs: { iron_rod: 1 },
            outputs: { screws: 4 }
        },
        {
            id: "manual_copper_wire",
            name: "Draw Copper Wire",
            requiresWorkbench: true,
            requiredTier: 1,
            inputs: { copper_ingot: 1 },
            outputs: { copper_wire: 3 }
        },
        {
            id: "manual_cable",
            name: "Twist Cable",
            requiresWorkbench: true,
            requiredTier: 1,
            inputs: { copper_wire: 2 },
            outputs: { cable: 1 }
        },
        {
            id: "manual_concrete",
            name: "Mix Concrete",
            requiresWorkbench: true,
            requiredTier: 1,
            inputs: { limestone: 3 },
            outputs: { concrete: 1 }
        },
        {
            id: "manual_steel_ingot",
            name: "Forge Steel Ingot",
            requiresWorkbench: true,
            requiredTier: 2,
            inputs: { iron_ore: 2, coal: 2 },
            outputs: { steel_ingot: 2 }
        },
        {
            id: "manual_reinforced_plate",
            name: "Assemble Reinforced Plate",
            requiresWorkbench: true,
            requiredTier: 2,
            inputs: { iron_plate: 3, screws: 6 },
            outputs: { reinforced_plate: 1 }
        },
        {
            id: "manual_rotor",
            name: "Assemble Rotor",
            requiresWorkbench: true,
            requiredTier: 2,
            inputs: { iron_rod: 4, screws: 8 },
            outputs: { rotor: 1 }
        },
        {
            id: "manual_quartz_crystal",
            name: "Cut Quartz Crystal",
            requiresWorkbench: true,
            requiredTier: 2,
            inputs: { quartz_ore: 2 },
            outputs: { quartz_crystal: 1 }
        },
        {
            id: "manual_modular_frame",
            name: "Weld Modular Frame",
            requiresWorkbench: true,
            requiredTier: 2,
            inputs: { reinforced_plate: 2, iron_rod: 4 },
            outputs: { modular_frame: 1 }
        },
        {
            id: "manual_stator",
            name: "Wind Stator",
            requiresWorkbench: true,
            requiredTier: 2,
            inputs: { steel_ingot: 2, copper_wire: 6 },
            outputs: { stator: 1 }
        },
        {
            id: "manual_circuit_board",
            name: "Solder Circuit Board",
            requiresWorkbench: true,
            requiredTier: 2,
            inputs: { copper_wire: 4, quartz_crystal: 2 },
            outputs: { circuit_board: 1 }
        },
        {
            id: "manual_titanium_ingot",
            name: "Smelt Titanium Ingot",
            requiresWorkbench: true,
            requiredTier: 3,
            inputs: { titanium_ore: 2 },
            outputs: { titanium_ingot: 1 }
        },
        {
            id: "manual_quickwire",
            name: "Draw Quickwire",
            requiresWorkbench: true,
            requiredTier: 3,
            inputs: { titanium_ingot: 1 },
            outputs: { quickwire: 4 }
        },
        {
            id: "manual_heavy_modular_frame",
            name: "Fabricate Heavy Frame",
            requiresWorkbench: true,
            requiredTier: 3,
            inputs: { modular_frame: 2, steel_ingot: 4, concrete: 4, screws: 10 },
            outputs: { heavy_modular_frame: 1 }
        },
        {
            id: "manual_motor",
            name: "Assemble Motor",
            requiresWorkbench: true,
            requiredTier: 3,
            inputs: { rotor: 2, stator: 2, cable: 2, quickwire: 4 },
            outputs: { motor: 1 }
        },
        {
            id: "manual_computer",
            name: "Assemble Computer",
            requiresWorkbench: true,
            requiredTier: 3,
            inputs: { circuit_board: 2, cable: 4, quartz_crystal: 2, screws: 8 },
            outputs: { computer: 1 }
        },
        {
            id: "manual_orbital_core",
            name: "Assemble Orbital Core",
            requiresWorkbench: true,
            requiredTier: 3,
            inputs: { heavy_modular_frame: 1, motor: 1, computer: 1, quickwire: 6 },
            outputs: { orbital_core: 1 }
        },
        {
            id: "manual_gunpowder",
            name: "Schwarzpulver",
            requiresWorkbench: true,
            requiredTier: 1,
            inputs: { sulfur_ore: 2 },
            outputs: { gunpowder: 1 }
        },
        {
            id: "manual_tnt",
            name: "TNT",
            requiresWorkbench: true,
            requiredTier: 1,
            inputs: { gunpowder: 2, iron_plate: 2 },
            outputs: { tnt: 1 }
        }
    ],
    drillTiers: [
        {
            tier: 1,
            id: "drill_tier_1",
            name: "Mk1 Hand Drill",
            maxOreTier: 1,
            extractYield: 1,
            cooldownMs: 450,
            cost: {}
        },
        {
            tier: 2,
            id: "drill_tier_2",
            name: "Mk2 Rotary Bore",
            maxOreTier: 2,
            extractYield: 2,
            cooldownMs: 350,
            cost: { reinforced_plate: 4, rotor: 2 }
        },
        {
            tier: 3,
            id: "drill_tier_3",
            name: "Mk3 Caterium Cutter",
            maxOreTier: 3,
            extractYield: 3,
            cooldownMs: 250,
            cost: { modular_frame: 4, circuit_board: 4 }
        }
    ],
    machineTiers: [
        {
            tier: 1,
            id: "mach_tier_1",
            name: "Tier 1 Basic Automation",
            speedMultiplier: 1.0,
            maxExtractorOreTier: 1,
            cost: {}
        },
        {
            tier: 2,
            id: "mach_tier_2",
            name: "Tier 2 Industrial Logistics",
            speedMultiplier: 1.0,
            maxExtractorOreTier: 2,
            cost: {}
        },
        {
            tier: 3,
            id: "mach_tier_3",
            name: "Tier 3 Orbital Manufacturing",
            speedMultiplier: 1.0,
            maxExtractorOreTier: 3,
            cost: {}
        }
    ],
    milestones: MILESTONES,
    finalGoal: FINAL_GOAL,
    starterInventory: {
        iron_plate: 24,
        iron_rod: 16,
        copper_wire: 16
    },
    goalRequired: MILESTONES[0].required
};

function normalizeMachineDef(m) {
    if (!m || typeof m !== "object") return m;
    const requiredMachineTier = m.requiredMachineTier !== undefined ? m.requiredMachineTier : (m.tier ?? 1);
    const tier = m.tier !== undefined ? m.tier : requiredMachineTier;
    const unlockedByMilestone = m.unlockedByMilestone !== undefined
        ? m.unlockedByMilestone
        : (m.requiredMilestoneId ?? null);
    const storageCapacity = m.storageCapacity !== undefined ? m.storageCapacity : 0;
    if (
        m.requiredMachineTier === requiredMachineTier &&
        m.tier === tier &&
        m.unlockedByMilestone === unlockedByMilestone &&
        m.storageCapacity === storageCapacity
    ) {
        return m;
    }
    return Object.assign({}, m, {
        tier,
        requiredMachineTier,
        unlockedByMilestone,
        storageCapacity
    });
}

function normalizeRecipeDef(r) {
    if (!r || typeof r !== "object") return r;
    const requiredMachineTier = r.requiredMachineTier !== undefined ? r.requiredMachineTier : (r.tier ?? 1);
    const tier = r.tier !== undefined ? r.tier : requiredMachineTier;
    const unlockedByMilestone = r.unlockedByMilestone !== undefined
        ? r.unlockedByMilestone
        : (r.requiredMilestoneId ?? null);
    if (
        r.requiredMachineTier === requiredMachineTier &&
        r.tier === tier &&
        r.unlockedByMilestone === unlockedByMilestone
    ) {
        return r;
    }
    return Object.assign({}, r, {
        tier,
        requiredMachineTier,
        unlockedByMilestone
    });
}

function normalizeManualRecipeDef(r) {
    if (!r || typeof r !== "object") return r;
    const requiredTier = r.requiredTier !== undefined ? r.requiredTier : (r.tier ?? 1);
    const tier = r.tier !== undefined ? r.tier : requiredTier;
    const unlockedByMilestone = r.unlockedByMilestone !== undefined
        ? r.unlockedByMilestone
        : (r.requiredMilestoneId ?? null);
    if (
        r.requiredTier === requiredTier &&
        r.tier === tier &&
        r.unlockedByMilestone === unlockedByMilestone
    ) {
        return r;
    }
    return Object.assign({}, r, {
        tier,
        requiredTier,
        unlockedByMilestone
    });
}

export function buildCatalogIndex(rawCatalog = DEFAULT_CATALOG) {
    const rawInput = rawCatalog || DEFAULT_CATALOG;
    const biomes = Array.isArray(rawInput.biomes) ? rawInput.biomes : DEFAULT_CATALOG.biomes;
    const ores = Array.isArray(rawInput.ores) ? rawInput.ores : DEFAULT_CATALOG.ores;
    const items = Array.isArray(rawInput.items) ? rawInput.items : DEFAULT_CATALOG.items;
    const rawMachines = Array.isArray(rawInput.machines) ? rawInput.machines : DEFAULT_CATALOG.machines;
    const rawRecipes = Array.isArray(rawInput.recipes) ? rawInput.recipes : DEFAULT_CATALOG.recipes;
    const rawManualRecipes = Array.isArray(rawInput.manualRecipes) ? rawInput.manualRecipes : DEFAULT_CATALOG.manualRecipes;
    const machines = rawMachines.map(normalizeMachineDef);
    const recipes = rawRecipes.map(normalizeRecipeDef);
    const manualRecipes = rawManualRecipes.map(normalizeManualRecipeDef);
    const drillTiers = Array.isArray(rawInput.drillTiers)
        ? rawInput.drillTiers.slice().sort((a, b) => a.tier - b.tier)
        : DEFAULT_CATALOG.drillTiers;
    const machineTiers = Array.isArray(rawInput.machineTiers)
        ? rawInput.machineTiers.slice().sort((a, b) => a.tier - b.tier)
        : DEFAULT_CATALOG.machineTiers;
    const milestones = Array.isArray(rawInput.milestones) ? rawInput.milestones : DEFAULT_CATALOG.milestones;
    const raw = Object.assign({}, rawInput, {
        biomes,
        ores,
        items,
        machines,
        recipes,
        manualRecipes,
        drillTiers,
        machineTiers,
        milestones
    });

    const biomesByIndex = biomes.slice();
    const biomesById = createDualLookup(biomesByIndex, (b) => b.id);
    const biomeIndexById = createDualLookup(
        biomesByIndex.map((b, idx) => ({ id: b.id, idx })),
        (entry) => entry.id
    );
    // Keep biomeIndexById returning numeric index for both .get(id) and [id]
    const biomeIdxMap = {};
    const biomeIdxInternal = new Map();
    for (let i = 0; i < biomesByIndex.length; i++) {
        biomeIdxMap[biomesByIndex[i].id] = i;
        biomeIdxInternal.set(biomesByIndex[i].id, i);
    }
    Object.defineProperties(biomeIdxMap, {
        size: { enumerable: false, get() { return biomeIdxInternal.size; } },
        get: { enumerable: false, value(k) { return biomeIdxInternal.get(k); } },
        has: { enumerable: false, value(k) { return biomeIdxInternal.has(k); } }
    });

    const oresById = createDualLookup(ores, (o) => o.id);
    const itemsById = createDualLookup(items, (it) => it.id);
    const machinesById = createDualLookup(machines, (m) => m.id);
    const recipesById = createDualLookup(recipes, (r) => r.id);
    const manualRecipesById = createDualLookup(manualRecipes, (r) => r.id);
    const milestonesById = createDualLookup(milestones, (m) => m.id);

    const recipesByMachinePairs = [];
    const groupedRecipes = new Map();
    for (const recipe of recipes) {
        let list = groupedRecipes.get(recipe.machineId);
        if (!list) {
            list = [];
            groupedRecipes.set(recipe.machineId, list);
        }
        list.push(recipe);
    }
    for (const [mId, list] of groupedRecipes.entries()) {
        recipesByMachinePairs.push({ id: mId, list });
    }
    const recipesByMachineId = createDualLookup(
        Array.from(groupedRecipes.entries()),
        (pair) => pair[0]
    );
    // Fix values of recipesByMachineId to be the array directly
    const recipesByMachineDual = {};
    Object.defineProperties(recipesByMachineDual, {
        size: { enumerable: false, get() { return groupedRecipes.size; } },
        get: { enumerable: false, value(k) { return groupedRecipes.get(k); } },
        has: { enumerable: false, value(k) { return groupedRecipes.has(k); } },
        keys: { enumerable: false, value() { return groupedRecipes.keys(); } },
        values: { enumerable: false, value() { return groupedRecipes.values(); } },
        entries: { enumerable: false, value() { return groupedRecipes.entries(); } }
    });
    for (const [mId, list] of groupedRecipes.entries()) {
        recipesByMachineDual[mId] = list;
    }

    const drillTiersByTier = createDualLookup(drillTiers, (dt) => dt.tier);
    const machineTiersByTier = createDualLookup(machineTiers, (mt) => mt.tier);

    // Unused helper reference cleanup
    void biomeIndexById;
    void recipesByMachineId;
    void recipesByMachinePairs;

    return {
        raw,
        biomesByIndex,
        biomesById,
        biomeIndexById: biomeIdxMap,
        oresById,
        itemsById,
        machinesById,
        recipesById,
        recipesByMachineId: recipesByMachineDual,
        manualRecipes,
        manualRecipesById,
        milestones,
        milestonesById,
        drillTiersByTier,
        machineTiersByTier
    };
}

export function encodeUint8ArrayToBase64(bytes) {
    if (!bytes || bytes.length === 0) {
        return "";
    }
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (typeof Buffer === "function") {
        return Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength).toString("base64");
    }
    let binary = "";
    const chunkSize = 8192;
    for (let i = 0; i < u8.length; i += chunkSize) {
        const end = Math.min(i + chunkSize, u8.length);
        let chunk = "";
        for (let j = i; j < end; j++) {
            chunk += String.fromCharCode(u8[j]);
        }
        binary += chunk;
    }
    return btoa(binary);
}

export function decodeBase64ToUint8Array(base64) {
    if (typeof base64 !== "string" || base64.length === 0) {
        return new Uint8Array(0);
    }
    if (typeof Buffer === "function") {
        const buf = Buffer.from(base64, "base64");
        return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength).slice();
    }
    const binary = atob(base64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        out[i] = binary.charCodeAt(i);
    }
    return out;
}
