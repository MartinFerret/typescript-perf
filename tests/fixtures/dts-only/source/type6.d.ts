export type Join6<T extends string[], S extends string> = T extends [infer H extends string, ...infer R extends string[]] ? R["length"] extends 0 ? H : `${H}${S}${Join6<R, S>}` : "";
export type Sample6 = Join6<["a6", "b", "c", "d", "e", "f", "g", "h"], "-">;
export declare const sample6: Sample6;
