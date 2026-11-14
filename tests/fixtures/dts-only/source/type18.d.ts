export type Join18<T extends string[], S extends string> = T extends [infer H extends string, ...infer R extends string[]] ? R["length"] extends 0 ? H : `${H}${S}${Join18<R, S>}` : "";
export type Sample18 = Join18<["a18", "b", "c", "d", "e", "f", "g", "h"], "-">;
export declare const sample18: Sample18;
