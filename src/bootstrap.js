'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { ensureWorkspaceLibrary, scaffoldProject } = require('./tech-stacks');

// Inspect the selected folder without creating, deleting or changing any files.
async function assertStartupFolder(workspace) {
    if (!workspace) throw Error('ATGV Start requires an open folder. Open an empty folder or an existing folder containing .atgv.');
    const entries = await fs.readdir(workspace, { withFileTypes: true });
    if (entries.length === 0) return 'empty';
    const marker = entries.find(entry => entry.name === '.atgv');
    if (marker && marker.isDirectory() && !marker.isSymbolicLink()) {
        const stat = await fs.lstat(path.join(workspace, '.atgv'));
        if (stat.isDirectory() && !stat.isSymbolicLink()) return 'existing';
    }
    throw Error('ATGV Start blocked: the selected folder is not empty and does not contain a real .atgv directory. Open an empty folder or an existing ATGV workspace. Existing files were not changed.');
}

// Initializes the workspace and library folders, optionally scaffolding existing projects.
async function initializeWorkspaceFolders(workspace, registry, { scaffoldProjects = true } = {}) {
    if (!workspace || !registry) {
        return { initialized: false, projects: 0 };
    }

    await registry.ensureRoot();
    await ensureWorkspaceLibrary(workspace);
    const projects = await registry.list();

    if (scaffoldProjects) {
        for (const project of projects) {
            await scaffoldProject(workspace, project);
        }
    }

    return { initialized: true, projects: projects.length };
}

// Prepares a trusted writable workspace and installs the library only when verification requires it.
async function prepareStartupWorkspace(
    workspace,
    registry,
    { trusted, writable = true, initialize = initializeWorkspaceFolders, verified, pull } = {}
) {
    if (!workspace || !registry || trusted !== true || writable === false) {
        return { initialized: false, library: 'skipped' };
    }

    await assertStartupFolder(workspace);
    await initialize(workspace, registry, { scaffoldProjects: false });

    if (await verified(workspace)) {
        return { initialized: true, library: 'existing' };
    }

    try {
        await pull(workspace);
        if (!await verified(workspace)) {
            throw Error('Downloaded Library did not pass activation checks.');
        }
        return { initialized: true, library: 'installed' };
    } catch (error) {
        return { initialized: true, library: 'unavailable', error };
    }
}

// Builds an installation identity from the manifest metadata to detect same-version replacements.
async function installationSignature(extensionDirectory, version) {
    const manifest = path.join(extensionDirectory, 'package.json');
    const stat = await fs.stat(manifest, { bigint: true });
    // Replacements can share a change time, and the filesystem can reuse file IDs.
    const digest = require('node:crypto').createHash('sha256').update(await fs.readFile(manifest)).digest('hex');
    return `${version}|${path.resolve(extensionDirectory)}|${stat.dev}|${stat.ino}|${stat.birthtimeNs}|${stat.ctimeNs}|${digest}`;
}

// Selects the lifecycle action based on a pending start or changed installation signature.
function lifecycleAction(signature, lastSignature, pendingStart) {
    if (pendingStart) {
        return 'start';
    }
    if (signature !== lastSignature) {
        return 'offer-reload';
    }
    return 'none';
}

module.exports = {
    assertStartupFolder,
    initializeWorkspaceFolders,
    prepareStartupWorkspace,
    installationSignature,
    lifecycleAction
};
