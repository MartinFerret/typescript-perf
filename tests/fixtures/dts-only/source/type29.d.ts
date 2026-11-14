export type Join29<T extends string[], S extends string> = T extends [infer H extends string, ...infer R extends string[]] ? R["length"] extends 0 ? H : `${H}${S}${Join29<R, S>}` : "";
export type Sample29 = Join29<["a29", "b", "c", "d", "e", "f", "g", "h"], "-">;
export declare const sample29: Sample29;
