export type Join1<T extends string[], S extends string> = T extends [infer H extends string, ...infer R extends string[]] ? R["length"] extends 0 ? H : `${H}${S}${Join1<R, S>}` : "";
export type Sample1 = Join1<["a1", "b", "c", "d", "e", "f", "g", "h"], "-">;
export declare const sample1: Sample1;
