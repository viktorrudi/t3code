import { expect, it } from "vite-plus/test";
import { parseLinuxBattery, parseMacBattery } from "./HostResources.battery.ts";

it("reads only a valid internal battery and preserves unknown charging state", () => {
  expect(
    parseMacBattery(
      "Now drawing from 'AC Power'\n -InternalBattery-0 (id=123) 87%; charging; 0:24 remaining present: true",
    ),
  ).toEqual({ percent: 87, charging: true });
  expect(parseMacBattery(" -InternalBattery-0 (id=123) 9%; discharging; 1:00 remaining")).toEqual({
    percent: 9,
    charging: false,
  });
  expect(parseMacBattery(" -InternalBattery-0 (id=123) 100%; charged; 0:00 remaining")).toEqual({
    percent: 100,
    charging: false,
  });
  expect(
    parseMacBattery(" -InternalBattery-0 (id=123) 75%; finishing charge; 0:00 remaining"),
  ).toEqual({ percent: 75, charging: null });
  for (const output of [
    "Now drawing from 'AC Power'",
    "UPS 30%; charging",
    " -InternalBattery-0 101%; charging",
  ])
    expect(parseMacBattery(output)).toBeNull();
});

it("reads present system batteries from Linux sysfs attributes", () => {
  const battery = (attributes: Record<string, string>) => ({
    type: "Battery",
    present: "1",
    ...attributes,
  });
  expect(parseLinuxBattery([battery({ status: "Charging", capacity: "42" })])).toEqual({
    percent: 42,
    charging: true,
  });
  for (const status of ["Discharging", "Full", "Not charging"])
    expect(parseLinuxBattery([battery({ status, capacity: "80" })])?.charging).toBe(false);
  expect(parseLinuxBattery([battery({ status: "Unknown", capacity: "80" })])).toEqual({
    percent: 80,
    charging: null,
  });
  expect(
    parseLinuxBattery([
      battery({ status: "Discharging", charge_now: "2211000", charge_full: "4422000" }),
    ]),
  ).toEqual({ percent: 50, charging: false });
  expect(
    parseLinuxBattery([
      { type: "Mains" },
      battery({ status: "Discharging", capacity: "50", energy_full: "20000000" }),
      battery({ status: "Unknown", capacity: "100", energy_full: "60000000" }),
      { type: "Battery", scope: "Device", capacity: "5", status: "Charging" },
    ]),
  ).toEqual({ percent: 87.5, charging: false });
  for (const supplies of [
    [],
    [{ type: "Mains" }],
    [battery({ present: "0", capacity: "50" })],
    [battery({ capacity: "101" })],
    [battery({ capacity: "" })],
    [battery({ energy_now: "5", energy_full: "0" })],
    [battery({ capacity: "50" }), battery({ capacity: "garbage" })],
  ])
    expect(parseLinuxBattery(supplies)).toBeNull();
});
