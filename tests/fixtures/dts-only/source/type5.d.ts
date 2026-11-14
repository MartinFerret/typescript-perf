export type Join5<T extends string[], S extends string> = T extends [infer H extends string, ...infer R extends string[]] ? R["length"] extends 0 ? H : `${H}${S}${Join5<R, S>}` : "";
export type Sample5 = Join5<["a5", "b", "c", "d", "e", "f", "g", "h"], "-">;
export declare const sample5: Sample5;
