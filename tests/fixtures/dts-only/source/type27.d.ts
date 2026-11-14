export type Join27<T extends string[], S extends string> = T extends [infer H extends string, ...infer R extends string[]] ? R["length"] extends 0 ? H : `${H}${S}${Join27<R, S>}` : "";
export type Sample27 = Join27<["a27", "b", "c", "d", "e", "f", "g", "h"], "-">;
export declare const sample27: Sample27;
