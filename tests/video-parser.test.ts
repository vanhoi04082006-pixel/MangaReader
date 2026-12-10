// Unit tests — Smart Filename Parser + File Matching + Compression profiles (pure, khong IO)
import { describe, test, expect } from "bun:test";
import {
  parseFilename,
  pairFiles,
  normalizeEpisodeNumber,
  seriesKeyOf,
} from "../src/lib/video/filename-parser";
import { resolveEncodeParams, resolveProfile } from "../src/lib/video/profiles";

describe("parseFilename — cac dinh dang pho bien", () => {
  test("dang 'Name - NN.ext' (vi du Sister Breeder)", () => {
    const v = parseFilename("Sister Breeder - 01.mp4");
    expect(v.seriesTitle).toBe("Sister Breeder");
    expect(v.episodeNumber).toBe("1");
    expect(v.kind).toBe("video");
    const t = parseFilename("Sister Breeder - 01.jpg");
    expect(t.kind).toBe("image");
    expect(t.episodeNumber).toBe("1");
  });

  test("so co leading zero 001", () => {
    expect(parseFilename("Anime Name - 001.mkv").episodeNumber).toBe("1");
    expect(normalizeEpisodeNumber("001")).toBe("1");
    expect(normalizeEpisodeNumber("12.5")).toBe("12.5");
  });

  test("Episode/EP/E patterns", () => {
    expect(parseFilename("Anime Name - Episode 01.mp4").episodeNumber).toBe("1");
    expect(parseFilename("Anime Name - EP01.mp4").episodeNumber).toBe("1");
    expect(parseFilename("Anime Name - E01.mp4").episodeNumber).toBe("1");
    expect(parseFilename("Anime Name - Chapter 5.mp4").episodeNumber).toBe("5");
  });

  test("S01E01 + season", () => {
    const p = parseFilename("Anime Name - S02E07.mp4");
    expect(p.season).toBe(2);
    expect(p.episodeNumber).toBe("7");
    expect(p.seriesTitle).toBe("Anime Name");
    expect(p.confidence).toBe("high");
  });

  test("khong nham 1080p la so tap", () => {
    const p = parseFilename("Anime Name - 01 [1080p].mp4");
    expect(p.episodeNumber).toBe("1");
    expect(p.seriesTitle).toBe("Anime Name");
    const q = parseFilename("Anime Name - 03 720p.webm");
    expect(q.episodeNumber).toBe("3");
  });

  test("khong nham nam phat hanh la so tap", () => {
    const y = parseFilename("Movie Title 2024.mp4");
    expect(y.episodeNumber).toBeNull();
    const withEp = parseFilename("Anime 2024 - 01.mp4");
    expect(withEp.episodeNumber).toBe("1");
    expect(withEp.seriesTitle).toBe("Anime 2024");
  });

  test("ten bo chua so va dau gach ngang", () => {
    const p = parseFilename("86 - Eighty Six - 01.mp4");
    expect(p.episodeNumber).toBe("1");
    expect(seriesKeyOf(p.seriesTitle)).toBe("86 eighty six");
  });

  test("tap le 12.5 va OVA", () => {
    expect(parseFilename("Show - 12.5.mkv").episodeNumber).toBe("12.5");
    const ova = parseFilename("Show - OVA.mp4");
    expect(ova.episodeNumber).toBe("OVA");
    expect(ova.episodeSort).toBeGreaterThan(9000);
  });

  test("thumbnail hint suffix _cover", () => {
    const t = parseFilename("Anime Name - 01_cover.png");
    expect(t.episodeNumber).toBe("1");
    expect(t.thumbnailHint).toBe(true);
  });

  test("khong phan biet hoa thuong khi matching", () => {
    expect(seriesKeyOf("SISTER BREEDER")).toBe(seriesKeyOf("sister breeder"));
  });
});

describe("pairFiles — ghep tu dong khong phthuoc thu tu chon file", () => {
  const files = [
    { name: "Sister Breeder - 02.mp4", size: 200 },
    { name: "Sister Breeder - 01.jpg", size: 10 },
    { name: "Sister Breeder - 03.mp4", size: 300 },
    { name: "Sister Breeder - 01.mp4", size: 100 },
    { name: "Sister Breeder - 02.jpg", size: 11 },
    { name: "Sister Breeder - 03.jpg", size: 12 },
  ];

  test("ghep dung ca 3 tap du xao tron thu tu", () => {
    const r = pairFiles(files);
    expect(r.episodes.length).toBe(3);
    expect(r.episodes.map((e) => e.episodeNumber)).toEqual(["1", "2", "3"]);
    expect(r.episodes.every((e) => e.status === "MATCHED")).toBe(true);
    expect(r.episodes[0].video?.name).toBe("Sister Breeder - 01.mp4");
    expect(r.episodes[0].thumbnail?.name).toBe("Sister Breeder - 01.jpg");
  });

  test("thieu thumbnail / thieu video co trang thai rieng", () => {
    const r = pairFiles([
      { name: "A - 01.mp4", size: 1 },
      { name: "A - 02.jpg", size: 1 },
    ]);
    const byEp = Object.fromEntries(r.episodes.map((e) => [e.episodeNumber, e.status]));
    expect(byEp["1"]).toBe("MISSING_THUMBNAIL");
    expect(byEp["2"]).toBe("MISSING_VIDEO");
  });

  test("trung so tap -> DUPLICATE + needsReview", () => {
    const r = pairFiles([
      { name: "A - 01.mp4", size: 1 },
      { name: "A - 01 (1080p).mp4", size: 2 },
      { name: "A - 01.jpg", size: 1 },
    ]);
    expect(r.episodes[0].status).toBe("DUPLICATE_VIDEO");
    expect(r.episodes[0].needsReview).toBe(true);
  });

  test("100 tap tong hop xao tron van ghep het", () => {
    const many: Array<{ name: string; size: number }> = [];
    for (let i = 1; i <= 100; i++) {
      const n = String(i).padStart(2, "0");
      many.push({ name: `Series X - ${n}.mp4`, size: i });
      many.push({ name: `Series X - ${n}.webp`, size: i });
    }
    // Xao tron gia lap: dao nguoc thu tu
    many.reverse();
    const r = pairFiles(many);
    expect(r.episodes.length).toBe(100);
    expect(r.episodes.every((e) => e.status === "MATCHED")).toBe(true);
    expect(r.episodes[0].episodeNumber).toBe("1");
    expect(r.episodes[99].episodeNumber).toBe("100");
  });

  test("anh bia bo phim khong so tap -> seriesCoverCandidates", () => {
    const r = pairFiles([
      { name: "cover.jpg", size: 5 },
      { name: "Show - 01.mp4", size: 5 },
      { name: "Show - 01.jpg", size: 5 },
      { name: "readme.txt", size: 5 },
    ]);
    expect(r.seriesCoverCandidates.map((f) => f.name)).toContain("cover.jpg");
    expect(r.ignored.map((f) => f.name)).toContain("readme.txt");
  });
});

describe("compression profiles (content-aware)", () => {
  test("khong bao gio upscale resolution nguon thap", () => {
    const r = resolveEncodeParams("high", { width: 640, height: 360, fps: 24, bitrateBps: 800_000, durationSec: 600, fileSize: 60_000_000 });
    expect(r.outHeight).toBe(360);
    expect(r.scaled).toBe(false);
  });

  test("xuongs 1080p nguon ve 720p voi balanced", () => {
    const r = resolveEncodeParams("balanced", { width: 1920, height: 1080, fps: 30, bitrateBps: 8_000_000, durationSec: 1400, fileSize: 1_400_000_000 });
    expect(r.outHeight).toBe(720);
    expect(r.scaled).toBe(true);
    expect(r.outWidth % 2).toBe(0);
  });

  test("CRF nam trong dai cua profile va dieu chinh theo do phuc tap", () => {
    const calm = resolveEncodeParams("balanced", { width: 1280, height: 720, fps: 24, bitrateBps: 600_000, durationSec: 600, fileSize: 45_000_000 });
    const busy = resolveEncodeParams("balanced", { width: 1280, height: 720, fps: 24, bitrateBps: 6_000_000, durationSec: 600, fileSize: 450_000_000 });
    const prof = resolveProfile("balanced");
    expect(calm.crf).toBeGreaterThanOrEqual(prof.crfMin);
    expect(busy.crf).toBeLessThanOrEqual(prof.crfMax);
    expect(busy.crf).toBeLessThan(calm.crf); // canh phuc tap hon -> CRF thap hon (chat hon)
    expect(busy.complexity).not.toBe(calm.complexity);
  });

  test("profile khong ton tai -> fallback balanced", () => {
    expect(resolveProfile("khong-co").key).toBe("balanced");
    expect(resolveProfile(undefined).key).toBe("balanced");
  });
});
