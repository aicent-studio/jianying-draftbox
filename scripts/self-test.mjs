import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectEnvironment, inspectDraft, listDrafts } from '../server/jianying.mjs';
import { getJob, inspectPackageZip, startImportJob, startPackJob } from '../server/packager.mjs';

async function waitJob(jobId) {
  for (let i = 0; i < 200; i++) {
    const job = getJob(jobId);
    if (job.status === 'completed') return job;
    if (job.status === 'failed') throw new Error(`Job failed: ${job.error}`);
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Job timeout');
}

async function run() {
  console.log('1. Testing detectEnvironment()...');
  const env = await detectEnvironment();
  console.log('   activeVersion:', env.activeVersion, '| running:', env.jianyingRunning);
  console.log('   activeDraftRoot:', env.activeDraftRoot);
  console.log('   installations:', env.installations.map((i) => `${i.version}(${i.source}${i.isRunning ? ',RUNNING' : ''})`).join(', '));
  console.log('   userFonts:', env.userFonts.map((f) => `${f.name}[exists=${f.exists}]`).join(', '));
  assert.ok(env.draftRootExists, 'Expected activeDraftRoot to exist');

  console.log('2. Testing listDrafts()...');
  const drafts = listDrafts(env.activeDraftRoot);
  console.log('   Found drafts:', drafts.length);
  assert.ok(drafts.length > 0, 'Expected at least 1 draft');

  const target = drafts.find((d) => d.folderName === '11月29日') || drafts[0];
  console.log(`3. Testing inspectDraft("${target.folderName}")...`);
  const detail = await inspectDraft(target.folderPath);
  console.log('   coreSize:', detail.coreSizeBytes, 'backupSize:', detail.backupSizeBytes);
  console.log('   mediaItems discovered:', detail.mediaItems.length);
  for (const m of detail.mediaItems) {
    console.log(`     - [${m.status}] ${m.fileName} (${m.sourceLabel}) -> ${m.path || 'N/A'}`);
  }

  // Sandbox E2E pack + inspect + import test (never writes into real JianyingPro folder!)
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'jypacker-selftest-'));
  try {
    const sampleMedia = detail.mediaItems.filter((m) => m.status === 'found').slice(0, 2);
    const sampleZip = path.join(tmpRoot, `${target.folderName}_测试工程包.zip`);

    console.log(`4. Testing startPackJob() with ${sampleMedia.length} real media files...`);
    const packJob = startPackJob({
      draftPath: detail.folderPath,
      draftName: detail.displayName,
      sourceVersion: env.activeVersion,
      rootMetaEntry: detail.rootMetaEntry,
      mediaFiles: sampleMedia.map((m) => ({ path: m.path, fileName: m.fileName })),
      fontFiles: detail.userFonts.filter((f) => f.exists).slice(0, 1),
      excludeBackup: true,
      excludeMatting: false,
      outputZipPath: sampleZip,
      packageNote: '自动化端到端自测包',
    });
    const packDone = await waitJob(packJob.id);
    console.log('   Pack result:', packDone.result);
    assert.ok(fs.existsSync(sampleZip), 'ZIP should exist');
    assert.ok(packDone.result.zipSizeBytes > 0, 'ZIP should be non-empty');

    console.log('5. Testing inspectPackageZip()...');
    const pkgInfo = await inspectPackageZip(sampleZip);
    console.log('   Inspected:', pkgInfo.draftName, '| ver:', pkgInfo.sourceVersion, '| draftFiles:', pkgInfo.draftFileCount, '| media:', pkgInfo.mediaEntries.length, '| fonts:', pkgInfo.fontEntries.length);
    assert.equal(pkgInfo.isStandardBundle, true);
    assert.equal(pkgInfo.mediaEntries.length, sampleMedia.length);

    const mockNewPcDraftRoot = path.join(tmpRoot, 'NewPC_DraftRoot');
    const mockNewPcMediaDir = path.join(tmpRoot, 'NewPC_Media', target.folderName);

    console.log('6. Testing startImportJob() into isolated mock New PC folders...');
    const impJob = startImportJob({
      zipPath: sampleZip,
      targetDraftRoot: mockNewPcDraftRoot,
      targetDraftName: pkgInfo.draftName,
      conflictMode: 'rename',
      targetMediaDir: mockNewPcMediaDir,
      importMedia: true,
      installFonts: false,
    });
    const impDone = await waitJob(impJob.id);
    console.log('   Import result:', impDone.result);

    // Verify extracted files and root_meta_info.json
    assert.ok(fs.existsSync(path.join(impDone.result.targetDraftPath, 'draft_content.json')), 'draft_content.json must exist');
    assert.ok(!fs.existsSync(path.join(impDone.result.targetDraftPath, '.locked')), '.locked must NOT be copied');
    assert.ok(!fs.existsSync(path.join(impDone.result.targetDraftPath, '.backup')), '.backup must be excluded');
    for (const m of sampleMedia) {
      assert.ok(fs.existsSync(path.join(mockNewPcMediaDir, m.fileName)), `Media ${m.fileName} must exist in new PC media dir`);
    }

    const rmiPath = path.join(mockNewPcDraftRoot, 'root_meta_info.json');
    assert.ok(fs.existsSync(rmiPath), 'root_meta_info.json must be generated');
    const rmi = JSON.parse(fs.readFileSync(rmiPath, 'utf8'));
    assert.equal(rmi.all_draft_store.length, 1);
    assert.ok(rmi.all_draft_store[0].draft_fold_path.includes('NewPC_DraftRoot'), 'root_meta_info path must point to New PC');

    // Test rename conflict resolution by importing a second time
    console.log('7. Testing rename conflict handling on duplicate import...');
    const impJob2 = startImportJob({
      zipPath: sampleZip,
      targetDraftRoot: mockNewPcDraftRoot,
      targetDraftName: pkgInfo.draftName,
      conflictMode: 'rename',
      targetMediaDir: mockNewPcMediaDir,
      importMedia: false,
      installFonts: false,
    });
    const impDone2 = await waitJob(impJob2.id);
    console.log('   Duplicate import renamed to:', impDone2.result.finalDraftName);
    assert.notEqual(impDone2.result.finalDraftName, impDone.result.finalDraftName);
    const rmi2 = JSON.parse(fs.readFileSync(rmiPath, 'utf8'));
    assert.equal(rmi2.all_draft_store.length, 2);

    console.log('ALL SELF-TESTS PASSED!');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('SELF-TEST FAILED:', err);
  process.exit(1);
});
