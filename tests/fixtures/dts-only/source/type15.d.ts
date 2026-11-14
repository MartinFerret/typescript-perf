export type Join15<T extends string[], S extends string> = T extends [infer H extends string, ...infer R extends string[]] ? R["length"] extends 0 ? H : `${H}${S}${Join15<R, S>}` : "";
export type Sample15 = Join15<["a15", "b", "c", "d", "e", "f", "g", "h"], "-">;
export declare const sample15: Sample15;
