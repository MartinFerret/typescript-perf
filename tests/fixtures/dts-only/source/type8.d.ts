export type Join8<T extends string[], S extends string> = T extends [infer H extends string, ...infer R extends string[]] ? R["length"] extends 0 ? H : `${H}${S}${Join8<R, S>}` : "";
export type Sample8 = Join8<["a8", "b", "c", "d", "e", "f", "g", "h"], "-">;
export declare const sample8: Sample8;
