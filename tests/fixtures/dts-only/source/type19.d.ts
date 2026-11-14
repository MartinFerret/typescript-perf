export type Join19<T extends string[], S extends string> = T extends [infer H extends string, ...infer R extends string[]] ? R["length"] extends 0 ? H : `${H}${S}${Join19<R, S>}` : "";
export type Sample19 = Join19<["a19", "b", "c", "d", "e", "f", "g", "h"], "-">;
export declare const sample19: Sample19;
