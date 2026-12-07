// PlanetForge/js/catalog.js
// 1:1 mirror of PlanetForge.Core.Content.GameRegistry.Default and base64 utilities.

export const DEFAULT_CATALOG = {
    catalogVersion: 1,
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
            mineReserveRange: { min: 180, max: 240 },
            targetCount: 6,
            secondaryBiomeIds: ["crimson_dunes"]
        },
        {
            id: "copper_ore",
            name: "Copper Ore",
            tier: 1,
            requiredDrillTier: 1,
            biomeId: "meadow_flats",
            colorHex: "#d97745",
            mineReserveRange: { min: 160, max: 220 },
            targetCount: 5,
            secondaryBiomeIds: ["crimson_dunes"]
        },
        {
            id: "silicon_ore",
            name: "Silicon Quartz",
            tier: 2,
            requiredDrillTier: 2,
            biomeId: "crimson_dunes",
            colorHex: "#cbd5e1",
            mineReserveRange: { min: 140, max: 190 },
            targetCount: 4,
            secondaryBiomeIds: []
        },
        {
            id: "titanium_ore",
            name: "Titanium Vein",
            tier: 3,
            requiredDrillTier: 3,
            biomeId: "basalt_crags",
            colorHex: "#7dd3fc",
            mineReserveRange: { min: 110, max: 150 },
            targetCount: 3,
            secondaryBiomeIds: []
        },
        {
            id: "quantum_crystal",
            name: "Quantum Crystal",
            tier: 4,
            requiredDrillTier: 4,
            biomeId: "crystal_tundra",
            colorHex: "#c084fc",
            mineReserveRange: { min: 80, max: 120 },
            targetCount: 2,
            secondaryBiomeIds: []
        }
    ],
    items: [
        { id: "iron_ore", name: "Iron Ore", tier: 1, isRawOre: true, colorHex: "#8ca0b3" },
        { id: "copper_ore", name: "Copper Ore", tier: 1, isRawOre: true, colorHex: "#d97745" },
        { id: "silicon_ore", name: "Silicon Quartz", tier: 2, isRawOre: true, colorHex: "#cbd5e1" },
        { id: "titanium_ore", name: "Titanium Vein", tier: 3, isRawOre: true, colorHex: "#7dd3fc" },
        { id: "quantum_crystal", name: "Quantum Crystal", tier: 4, isRawOre: true, colorHex: "#c084fc" },

        { id: "iron_ingot", name: "Iron Ingot", tier: 1, isRawOre: false, colorHex: "#b8c7d9" },
        { id: "copper_ingot", name: "Copper Ingot", tier: 1, isRawOre: false, colorHex: "#e88c5d" },
        { id: "iron_plate", name: "Iron Plate", tier: 1, isRawOre: false, colorHex: "#94a3b8" },
        { id: "copper_wire", name: "Copper Wire", tier: 1, isRawOre: false, colorHex: "#f59e0b" },
        { id: "reinforced_frame", name: "Reinforced Frame", tier: 1, isRawOre: false, colorHex: "#64748b" },

        { id: "silicon_wafer", name: "Silicon Wafer", tier: 2, isRawOre: false, colorHex: "#e2e8f0" },
        { id: "circuit_board", name: "Circuit Board", tier: 2, isRawOre: false, colorHex: "#34d399" },
        { id: "titanium_ingot", name: "Titanium Ingot", tier: 2, isRawOre: false, colorHex: "#38bdf8" },

        { id: "servo_motor", name: "Servo Motor", tier: 3, isRawOre: false, colorHex: "#fbbf24" },
        { id: "orbital_relay", name: "Orbital Relay", tier: 4, isRawOre: false, colorHex: "#a855f7" }
    ],
    machines: [
        {
            id: "extractor",
            name: "Auto-Extractor",
            category: "Extractor",
            requiredMachineTier: 1,
            baseCycleMs: 1200,
            buildCost: { iron_plate: 4 },
            colorHex: "#eab308"
        },
        {
            id: "conveyor",
            name: "Conveyor Belt",
            category: "Transport",
            requiredMachineTier: 1,
            baseCycleMs: 400,
            buildCost: { iron_plate: 1 },
            colorHex: "#64748b"
        },
        {
            id: "smelter",
            name: "Smelter",
            category: "Processor",
            requiredMachineTier: 1,
            baseCycleMs: 1500,
            buildCost: { iron_plate: 6 },
            colorHex: "#ef4444"
        },
        {
            id: "constructor",
            name: "Constructor",
            category: "Processor",
            requiredMachineTier: 1,
            baseCycleMs: 1600,
            buildCost: { iron_plate: 6, copper_wire: 4 },
            colorHex: "#3b82f6"
        },
        {
            id: "assembler",
            name: "Assembler",
            category: "Processor",
            requiredMachineTier: 2,
            baseCycleMs: 2400,
            buildCost: { reinforced_frame: 6, copper_wire: 6 },
            colorHex: "#10b981"
        },
        {
            id: "quantum_fabricator",
            name: "Quantum Fabricator",
            category: "Processor",
            requiredMachineTier: 3,
            baseCycleMs: 3200,
            buildCost: { circuit_board: 4, titanium_ingot: 4 },
            colorHex: "#a855f7"
        }
    ],
    recipes: [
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
            id: "refine_silicon",
            machineId: "smelter",
            requiredMachineTier: 2,
            durationMs: 2000,
            inputs: { silicon_ore: 2 },
            outputs: { silicon_wafer: 1 }
        },
        {
            id: "smelt_titanium",
            machineId: "smelter",
            requiredMachineTier: 2,
            durationMs: 2400,
            inputs: { titanium_ore: 2 },
            outputs: { titanium_ingot: 1 }
        },
        {
            id: "make_iron_plate",
            machineId: "constructor",
            requiredMachineTier: 1,
            durationMs: 1500,
            inputs: { iron_ingot: 2 },
            outputs: { iron_plate: 2 }
        },
        {
            id: "make_copper_wire",
            machineId: "constructor",
            requiredMachineTier: 1,
            durationMs: 1500,
            inputs: { copper_ingot: 2 },
            outputs: { copper_wire: 3 }
        },
        {
            id: "make_reinforced_frame",
            machineId: "constructor",
            requiredMachineTier: 1,
            durationMs: 2200,
            inputs: { iron_plate: 2, iron_ingot: 2 },
            outputs: { reinforced_frame: 1 }
        },
        {
            id: "assemble_circuit",
            machineId: "assembler",
            requiredMachineTier: 2,
            durationMs: 2800,
            inputs: { copper_wire: 3, silicon_wafer: 1 },
            outputs: { circuit_board: 1 }
        },
        {
            id: "assemble_servo",
            machineId: "assembler",
            requiredMachineTier: 3,
            durationMs: 3200,
            inputs: { reinforced_frame: 1, copper_wire: 2, titanium_ingot: 1 },
            outputs: { servo_motor: 1 }
        },
        {
            id: "synthesize_relay",
            machineId: "quantum_fabricator",
            requiredMachineTier: 3,
            durationMs: 4000,
            inputs: { circuit_board: 2, servo_motor: 1, quantum_crystal: 2 },
            outputs: { orbital_relay: 1 }
        }
    ],
    drillTiers: [
        {
            tier: 1,
            id: "drill_mk1",
            name: "Mk1 Hand Drill",
            maxOreTier: 1,
            extractYield: 1,
            cooldownMs: 500,
            cost: {}
        },
        {
            tier: 2,
            id: "drill_mk2",
            name: "Mk2 Rotary Bore",
            maxOreTier: 2,
            extractYield: 2,
            cooldownMs: 400,
            cost: { iron_plate: 8, copper_wire: 8 }
        },
        {
            tier: 3,
            id: "drill_mk3",
            name: "Mk3 Plasma Cutter",
            maxOreTier: 3,
            extractYield: 3,
            cooldownMs: 320,
            cost: { reinforced_frame: 8, circuit_board: 4 }
        },
        {
            tier: 4,
            id: "drill_mk4",
            name: "Mk4 Quantum Extractor",
            maxOreTier: 4,
            extractYield: 4,
            cooldownMs: 250,
            cost: { servo_motor: 4, circuit_board: 6 }
        }
    ],
    machineTiers: [
        {
            tier: 1,
            id: "mach_mk1",
            name: "Mk1 Basic Grid",
            speedMultiplier: 1.00,
            maxExtractorOreTier: 1,
            unlocks: ["extractor", "conveyor", "smelter", "constructor"],
            cost: {}
        },
        {
            tier: 2,
            id: "mach_mk2",
            name: "Mk2 Industrial Grid",
            speedMultiplier: 1.35,
            maxExtractorOreTier: 2,
            unlocks: ["assembler", "refine_silicon", "smelt_titanium"],
            cost: { iron_plate: 10, reinforced_frame: 8, copper_wire: 10 }
        },
        {
            tier: 3,
            id: "mach_mk3",
            name: "Mk3 Hyper-Automation",
            speedMultiplier: 1.75,
            maxExtractorOreTier: 3,
            unlocks: ["quantum_fabricator", "assemble_servo", "synthesize_relay"],
            cost: { circuit_board: 6, titanium_ingot: 6, reinforced_frame: 6 }
        },
        {
            tier: 4,
            id: "mach_mk4",
            name: "Mk4 Singularity Overdrive",
            speedMultiplier: 2.50,
            maxExtractorOreTier: 4,
            unlocks: ["Automated Tier-4 extraction + 2.5x processing"],
            cost: { servo_motor: 4, quantum_crystal: 4 }
        }
    ],
    starterInventory: {
        iron_plate: 16,
        copper_wire: 10
    },
    goalRequired: {
        iron_plate: 20,
        circuit_board: 10,
        servo_motor: 6,
        orbital_relay: 4
    }
};

export function buildCatalogIndex(rawCatalog = DEFAULT_CATALOG) {
    const raw = rawCatalog || DEFAULT_CATALOG;
    const biomes = Array.isArray(raw.biomes) ? raw.biomes : DEFAULT_CATALOG.biomes;
    const ores = Array.isArray(raw.ores) ? raw.ores : DEFAULT_CATALOG.ores;
    const items = Array.isArray(raw.items) ? raw.items : DEFAULT_CATALOG.items;
    const machines = Array.isArray(raw.machines) ? raw.machines : DEFAULT_CATALOG.machines;
    const recipes = Array.isArray(raw.recipes) ? raw.recipes : DEFAULT_CATALOG.recipes;
    const drillTiers = Array.isArray(raw.drillTiers) ? raw.drillTiers.slice().sort((a, b) => a.tier - b.tier) : DEFAULT_CATALOG.drillTiers;
    const machineTiers = Array.isArray(raw.machineTiers) ? raw.machineTiers.slice().sort((a, b) => a.tier - b.tier) : DEFAULT_CATALOG.machineTiers;

    const biomesByIndex = biomes.slice();
    const biomesById = new Map();
    const biomeIndexById = new Map();
    for (let i = 0; i < biomesByIndex.length; i++) {
        const b = biomesByIndex[i];
        biomesById.set(b.id, b);
        biomeIndexById.set(b.id, i);
    }

    const oresById = new Map();
    for (const ore of ores) {
        oresById.set(ore.id, ore);
    }

    const itemsById = new Map();
    for (const item of items) {
        itemsById.set(item.id, item);
    }

    const machinesById = new Map();
    for (const machine of machines) {
        machinesById.set(machine.id, machine);
    }

    const recipesById = new Map();
    const recipesByMachineId = new Map();
    for (const recipe of recipes) {
        recipesById.set(recipe.id, recipe);
        let list = recipesByMachineId.get(recipe.machineId);
        if (!list) {
            list = [];
            recipesByMachineId.set(recipe.machineId, list);
        }
        list.push(recipe);
    }

    const drillTiersByTier = new Map();
    for (const dt of drillTiers) {
        drillTiersByTier.set(dt.tier, dt);
    }

    const machineTiersByTier = new Map();
    for (const mt of machineTiers) {
        machineTiersByTier.set(mt.tier, mt);
    }

    return {
        raw,
        biomesByIndex,
        biomesById,
        biomeIndexById,
        oresById,
        itemsById,
        machinesById,
        recipesById,
        recipesByMachineId,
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
