export type Join3<T extends string[], S extends string> = T extends [infer H extends string, ...infer R extends string[]] ? R["length"] extends 0 ? H : `${H}${S}${Join3<R, S>}` : "";
export type Sample3 = Join3<["a3", "b", "c", "d", "e", "f", "g", "h"], "-">;
export declare const sample3: Sample3;
