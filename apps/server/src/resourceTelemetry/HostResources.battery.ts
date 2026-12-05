import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

export function parseMacBattery(output: string) {
  const battery = /^\s*-InternalBattery[^\n]*?\s(\d+)%;\s*([^;\n]+)/m.exec(output);
  if (!battery) return null;
  const percent = Number(battery[1]);
  if (percent < 0 || percent > 100) return null;
  const state = battery[2]?.trim();
  return {
    percent,
    charging:
      state === "charging" ? true : state === "discharging" || state === "charged" ? false : null,
  };
}

const POWER_SUPPLY_ROOT = "/sys/class/power_supply";
const LINUX_BATTERY_ATTRIBUTES = [
  "scope",
  "present",
  "status",
  "capacity",
  "energy_now",
  "energy_full",
  "charge_now",
  "charge_full",
] as const;
type LinuxPowerSupply = Readonly<
  Partial<Record<"type" | (typeof LINUX_BATTERY_ATTRIBUTES)[number], string | undefined>>
>;

const sysfsNumber = (value: string | undefined) =>
  value !== undefined && /^\d+$/.test(value) ? Number(value) : null;

function linuxBatteryPercent(supply: LinuxPowerSupply) {
  const capacity = sysfsNumber(supply.capacity);
  if (capacity !== null) return capacity <= 100 ? capacity : null;
  for (const [now, full] of [
    [supply.energy_now, supply.energy_full],
    [supply.charge_now, supply.charge_full],
  ]) {
    const current = sysfsNumber(now);
    const total = sysfsNumber(full);
    if (current !== null && total !== null && total > 0)
      return Math.min(100, (current / total) * 100);
  }
  return null;
}

// Device-scoped batteries belong to peripherals such as mice; only system batteries power the host.
export function parseLinuxBattery(supplies: ReadonlyArray<LinuxPowerSupply>) {
  const batteries = supplies.filter(
    (supply) => supply.type === "Battery" && supply.scope !== "Device" && supply.present !== "0",
  );
  const readings = batteries.map((battery) => ({
    percent: linuxBatteryPercent(battery),
    weight: sysfsNumber(battery.energy_full) ?? 0,
  }));
  if (readings.length === 0 || readings.some(({ percent }) => percent === null)) return null;
  // Weight by pack size when every pack reports it; otherwise average equally.
  const weighted = readings.every(({ weight }) => weight > 0);
  let total = 0;
  let weights = 0;
  for (const { percent, weight } of readings) {
    total += (percent ?? 0) * (weighted ? weight : 1);
    weights += weighted ? weight : 1;
  }
  // Dual-battery laptops drain one pack while the idle one reports "Unknown".
  const states = batteries.map(({ status }) =>
    status === "Charging"
      ? true
      : status === "Discharging" || status === "Full" || status === "Not charging"
        ? false
        : null,
  );
  return {
    percent: total / weights,
    charging: states.includes(true) ? true : states.includes(false) ? false : null,
  };
}

export const readLinuxBattery = Effect.fn("HostResources.readLinuxBattery")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const read = (path: string) =>
    fs.readFileString(path).pipe(
      Effect.map((value) => value.trim()),
      Effect.orElseSucceed(() => undefined),
    );
  const supplies = yield* Effect.forEach(yield* fs.readDirectory(POWER_SUPPLY_ROOT), (name) =>
    Effect.gen(function* () {
      const directory = `${POWER_SUPPLY_ROOT}/${name}`;
      const type = yield* read(`${directory}/type`);
      if (type !== "Battery") return { type };
      const values = yield* Effect.forEach(LINUX_BATTERY_ATTRIBUTES, (attribute) =>
        read(`${directory}/${attribute}`),
      );
      const supply: LinuxPowerSupply = Object.fromEntries(
        LINUX_BATTERY_ATTRIBUTES.map((attribute, index) => [attribute, values[index]]),
      );
      return { ...supply, type };
    }),
  );
  return parseLinuxBattery(supplies);
});
