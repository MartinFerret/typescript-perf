export type Join13<T extends string[], S extends string> = T extends [infer H extends string, ...infer R extends string[]] ? R["length"] extends 0 ? H : `${H}${S}${Join13<R, S>}` : "";
export type Sample13 = Join13<["a13", "b", "c", "d", "e", "f", "g", "h"], "-">;
export declare const sample13: Sample13;
