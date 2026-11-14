export type Join20<T extends string[], S extends string> = T extends [infer H extends string, ...infer R extends string[]] ? R["length"] extends 0 ? H : `${H}${S}${Join20<R, S>}` : "";
export type Sample20 = Join20<["a20", "b", "c", "d", "e", "f", "g", "h"], "-">;
export declare const sample20: Sample20;
