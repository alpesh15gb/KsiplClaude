// Bulk photo upload: matching file names to people (src/shared/photo-match.ts).
import { describe, expect, it } from "vitest";
import { codeFromFileName, matchPhotoFile } from "@/shared/photo-match";

const roster = [
  { id: "a", code: "EMP0012", biometricCode: "12" },
  { id: "b", code: "EMP0013", biometricCode: "0045" },
  { id: "c", code: "KS-77", biometricCode: null },
  { id: "d", code: "EMP0099", biometricCode: "77" },
  { id: "e", code: "EMP0100", biometricCode: "77" },
];

describe("photo file matching", () => {
  it("takes the name without folders or extension", () => {
    expect(codeFromFileName("photos/site 2/EMP0012.JPG")).toBe("EMP0012");
    expect(codeFromFileName("C:\\pics\\ks-77.jpeg")).toBe("ks-77");
  });
  it("matches the employee code, ignoring case and trailing words", () => {
    expect(matchPhotoFile("emp0012.jpg", roster)).toBe("a");
    expect(matchPhotoFile("EMP0013 Ramesh Kumar.png", roster)).toBe("b");
    expect(matchPhotoFile("KS-77_new.webp", roster)).toBe("c");
  });
  it("falls back to the machine ID, ignoring leading zeros", () => {
    expect(matchPhotoFile("0012.jpg", roster)).toBe("a");
    expect(matchPhotoFile("45.jpg", roster)).toBe("b");
  });
  it("refuses a name that fits more than one person or no one", () => {
    expect(matchPhotoFile("77.jpg", roster)).toBeNull();
    expect(matchPhotoFile("EMP12.jpg", roster)).toBeNull();
    expect(matchPhotoFile(".jpg", roster)).toBeNull();
  });
});
