import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolveTrajectoryDir, zipTrajectories } from './zip-trajectories';

/** An archive's entries as [name, text], in archive order. */
function unzip(archive: Buffer): [string, string][] {
  return Object.entries(unzipSync(archive)).map(([name, data]) => [name, strFromU8(data)]);
}

describe('zipTrajectories', () => {
  let tmp: string;
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zip-trajectories-test-'));
  });
  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  /** A run's trajectories directory with two cases (written out of order) and a file that is not a trajectory. */
  function stagedRun(): string {
    const dir = path.join(tmp, '2026-11-07T10-00-00-000Z.trajectories');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'b.json'), '{"caseId":"b"}');
    fs.writeFileSync(path.join(dir, 'a.json'), '{"caseId":"a"}');
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'not a trajectory');
    return dir;
  }

  it('writes the zip next to the trajectories directory', () => {
    const dir = stagedRun();
    const { out } = zipTrajectories(dir);
    expect(out).toBe(`${dir}.zip`);
    expect(fs.existsSync(out)).toBe(true);
  });

  it('writes the zip to the output path it is given', () => {
    const out = path.join(tmp, 'share.zip');
    expect(zipTrajectories(stagedRun(), out).out).toBe(out);
    expect(fs.existsSync(out)).toBe(true);
  });

  it("bundles only the .json files, sorted, under a folder named after the run", () => {
    const { out, files } = zipTrajectories(stagedRun());
    expect(files).toBe(2);
    expect(unzip(fs.readFileSync(out))).toEqual([
      ['2026-11-07T10-00-00-000Z.trajectories/a.json', '{"caseId":"a"}'],
      ['2026-11-07T10-00-00-000Z.trajectories/b.json', '{"caseId":"b"}'],
    ]);
  });

  it('refuses a directory with no trajectories', () => {
    const dir = path.join(tmp, 'empty.trajectories');
    fs.mkdirSync(dir);
    expect(() => zipTrajectories(dir)).toThrow(`${dir} has no trajectories`);
  });
});

describe('resolveTrajectoryDir', () => {
  let tmp: string;
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'resolve-trajectory-dir-test-'));
  });
  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("finds a results file's trajectories next to it", () => {
    const dir = path.join(tmp, 'run.trajectories');
    fs.mkdirSync(dir);
    expect(resolveTrajectoryDir(path.join(tmp, 'run.json'))).toBe(dir);
  });

  it('takes a trajectories directory as it is', () => {
    const dir = path.join(tmp, 'run.trajectories');
    fs.mkdirSync(dir);
    expect(resolveTrajectoryDir(dir)).toBe(dir);
  });

  it('says where it looked when a run has no trajectories', () => {
    expect(() => resolveTrajectoryDir(path.join(tmp, 'missing.json'))).toThrow(`No trajectories at ${path.join(tmp, 'missing.trajectories')}`);
  });
});
