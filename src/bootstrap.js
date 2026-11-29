'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { ensureWorkspaceLibrary, scaffoldProject } = require('./tech-stacks');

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
    return `${version}|${path.resolve(extensionDirectory)}|${stat.dev}|${stat.ino}|${stat.birthtimeNs}|${stat.ctimeNs}`;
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
    initializeWorkspaceFolders,
    prepareStartupWorkspace,
    installationSignature,
    lifecycleAction
};
