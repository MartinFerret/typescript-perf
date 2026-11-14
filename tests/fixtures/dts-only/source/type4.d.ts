export type Join4<T extends string[], S extends string> = T extends [infer H extends string, ...infer R extends string[]] ? R["length"] extends 0 ? H : `${H}${S}${Join4<R, S>}` : "";
export type Sample4 = Join4<["a4", "b", "c", "d", "e", "f", "g", "h"], "-">;
export declare const sample4: Sample4;
