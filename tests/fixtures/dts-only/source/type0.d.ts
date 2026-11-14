export type Join0<T extends string[], S extends string> = T extends [infer H extends string, ...infer R extends string[]] ? R["length"] extends 0 ? H : `${H}${S}${Join0<R, S>}` : "";
export type Sample0 = Join0<["a0", "b", "c", "d", "e", "f", "g", "h"], "-">;
export declare const sample0: Sample0;
