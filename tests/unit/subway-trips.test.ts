import { expect, it } from "vitest";
import { inSeason, nearby, permits, plan, stops } from "../../src/lib/subway-trips";

const station = (id: string) => stops.find(s => s.id === id)!;
const find = (a: string,b: string,closed: string[] = []) =>
  plan(station(a),station(b),"Weekday", new Set(closed.map(id => station(id).complex)));

it("uses the actual train direction and stop count", () => {
  expect(find("L06","L01")[0]).toMatchObject([{line:"L",toward:"8 Av",count:4}]);
  expect(find("L01","L06")[0][0].toward).toContain("Canarsie");
});
it("only serves Wilson Av toward Manhattan", () => {
  expect(find("L20","L06").length).toBeGreaterThan(0);
  expect(find("L06","L20")).toEqual([]);
});
it("keeps express services off the accessible local platform", () => {
  expect(permits(station("626"),"626N","4")).toBe(false);
  expect(permits(station("626"),"626N","6")).toBe(true);
});
it("excludes outages at endpoints but permits passing through", () => {
  expect(find("L06","L01",["L01"])).toEqual([]);
  expect(find("L06","L01",["L03"])).toHaveLength(1);
});
it("does not connect unrelated services or use inaccessible endpoints", () => {
  expect(find("L06","R14")).toEqual([]);
  expect(find("B19","B16")).toEqual([]);
  expect(nearby(station("B19"),new Set()).every(x => x.s.access === "NS")).toBe(true);
});
it("excludes blocked transfers", () => {
  const result = find("R03","D24");
  expect(result[0]).toHaveLength(2);
  const change = result[0][0].end;
  expect(find("R03","D24",[change.id]).some(t => t[0].end.complex === change.complex)).toBe(false);
});
it("rejects expired schedules", () => {
  expect(inSeason("20990101")).toBe(false);
});
