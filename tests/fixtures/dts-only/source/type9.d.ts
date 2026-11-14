export type Join9<T extends string[], S extends string> = T extends [infer H extends string, ...infer R extends string[]] ? R["length"] extends 0 ? H : `${H}${S}${Join9<R, S>}` : "";
export type Sample9 = Join9<["a9", "b", "c", "d", "e", "f", "g", "h"], "-">;
export declare const sample9: Sample9;
