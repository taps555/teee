'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

function loadProjectsRouterWithPrisma(mockPrisma) {
  const prismaPath = require.resolve('../lib/prisma');
  const progressPath = require.resolve('../services/projectProgressService');
  const routePath = require.resolve('./projects');
  const oldPrisma = require.cache[prismaPath];
  const oldProgress = require.cache[progressPath];
  const oldRoute = require.cache[routePath];

  require.cache[prismaPath] = { id: prismaPath, filename: prismaPath, loaded: true, exports: mockPrisma };
  delete require.cache[progressPath];
  delete require.cache[routePath];

  const router = require(routePath);
  return {
    router,
    restore() {
      delete require.cache[routePath];
      delete require.cache[progressPath];
      if (oldRoute) require.cache[routePath] = oldRoute;
      if (oldProgress) require.cache[progressPath] = oldProgress;
      if (oldPrisma) require.cache[prismaPath] = oldPrisma;
      else delete require.cache[prismaPath];
    },
  };
}

function invokeRouter(router, { method = 'GET', url = '/', query = {}, user = undefined }) {
  return new Promise((resolve, reject) => {
    const req = {
      method,
      url,
      originalUrl: `/api/projects${url}`,
      query,
      headers: {},
      user,
    };
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        resolve({ status: this.statusCode, body: payload });
        return this;
      },
      send(payload) {
        resolve({ status: this.statusCode, body: payload });
        return this;
      },
    };
    router(req, res, (err) => {
      if (err) reject(err);
      else reject(new Error(`Route ${method} ${url} did not handle request`));
    });
  });
}

test('GET /api/projects?includeProgress=false skips attachProjectProgress and rabItem queries', async () => {
  let rabItemFindManyCalls = 0;
  const mockProjects = [
    {
      id: 'proj-1',
      name: 'Renovasi Kantor',
      client: { id: 'c1', name: 'PT Maju' },
      workCategories: [{ workCategoryId: 'wc1', isActive: true, workCategory: { id: 'wc1', code: 'SIPIL', isActive: true } }],
    },
  ];
  const mockPrisma = {
    project: {
      findMany: async () => mockProjects,
    },
    rabItem: {
      findMany: async () => {
        rabItemFindManyCalls += 1;
        return [];
      },
    },
  };

  const loaded = loadProjectsRouterWithPrisma(mockPrisma);
  try {
    const res = await invokeRouter(loaded.router, {
      method: 'GET',
      url: '/',
      query: { includeProgress: 'false' },
    });
    assert.equal(res.status, 200);
    assert.equal(rabItemFindManyCalls, 0);
    assert.equal(res.body.length, 1);
    assert.equal(res.body[0].id, 'proj-1');
    assert.equal(res.body[0].progress, undefined);
  } finally {
    loaded.restore();
  }
});

test('GET /api/projects attaches progress by default', async () => {
  let rabItemFindManyCalls = 0;
  const mockProjects = [
    {
      id: 'proj-1',
      name: 'Renovasi Kantor',
      client: { id: 'c1', name: 'PT Maju' },
      workCategories: [],
    },
  ];
  const mockPrisma = {
    project: {
      findMany: async () => mockProjects,
    },
    rabItem: {
      findMany: async () => {
        rabItemFindManyCalls += 1;
        return [
          {
            id: 'r1',
            projectId: 'proj-1',
            rapTotalPrice: 1000,
            rabTotalPrice: 1000,
            isHeaderOnly: false,
            bvItem: null,
            dailyProgress: [{ progressPercent: 50 }],
          },
        ];
      },
    },
  };

  const loaded = loadProjectsRouterWithPrisma(mockPrisma);
  try {
    const res = await invokeRouter(loaded.router, {
      method: 'GET',
      url: '/',
      query: {},
    });
    assert.equal(res.status, 200);
    assert.equal(rabItemFindManyCalls, 1);
    assert.equal(res.body.length, 1);
    assert.equal(res.body[0].progress, 50);
    assert.equal(res.body[0].phase, 'CONSTRUCTION');
    assert.equal(res.body[0].rabTotal, undefined);
  } finally {
    loaded.restore();
  }
});

test('GET /api/projects attaches rabTotal for OWNER from leaf rabItems only', async () => {
  const mockProjects = [
    {
      id: 'proj-1',
      name: 'Renovasi Kantor',
      client: { id: 'c1', name: 'PT Maju' },
      workCategories: [],
    },
  ];
  const mockPrisma = {
    project: {
      findMany: async () => mockProjects,
    },
    rabItem: {
      findMany: async () => [
        {
          id: 'header-1',
          projectId: 'proj-1',
          parentId: null,
          rapTotalPrice: 999999,
          rabTotalPrice: 999999,
          isHeaderOnly: true,
          bvItem: null,
          dailyProgress: [],
        },
        {
          id: 'parent-1',
          projectId: 'proj-1',
          parentId: null,
          rapTotalPrice: 500000,
          rabTotalPrice: 700000,
          isHeaderOnly: false,
          bvItem: null,
          dailyProgress: [],
        },
        {
          id: 'leaf-1',
          projectId: 'proj-1',
          parentId: 'parent-1',
          rapTotalPrice: 100000000,
          rabTotalPrice: 150000000,
          isHeaderOnly: false,
          bvItem: null,
          dailyProgress: [{ progressPercent: 20 }],
        },
        {
          id: 'leaf-2',
          projectId: 'proj-1',
          parentId: null,
          rapTotalPrice: 50000000,
          rabTotalPrice: 75000000,
          isHeaderOnly: false,
          bvItem: null,
          dailyProgress: [],
        },
      ],
    },
  };

  const loaded = loadProjectsRouterWithPrisma(mockPrisma);
  try {
    const res = await invokeRouter(loaded.router, {
      method: 'GET',
      url: '/',
      query: {},
      user: { id: 'u1', role: 'OWNER' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body[0].rabTotal, 225000000);
  } finally {
    loaded.restore();
  }
});

test('GET /api/projects omits rabTotal for non-OWNER/ADMIN roles including PERENCANA', async () => {
  const mockProjects = [
    {
      id: 'proj-1',
      name: 'Renovasi Kantor',
      client: { id: 'c1', name: 'PT Maju' },
      workCategories: [],
    },
  ];
  const mockPrisma = {
    project: {
      findMany: async () => mockProjects,
    },
    rabItem: {
      findMany: async () => [
        {
          id: 'leaf-1',
          projectId: 'proj-1',
          parentId: null,
          rapTotalPrice: 100000000,
          rabTotalPrice: 150000000,
          isHeaderOnly: false,
          bvItem: null,
          dailyProgress: [],
        },
      ],
    },
  };

  const loaded = loadProjectsRouterWithPrisma(mockPrisma);
  try {
    for (const role of ['PERENCANA', 'PELAKSANA', 'FINANCE', 'PURCHASING']) {
      const res = await invokeRouter(loaded.router, {
        method: 'GET',
        url: '/',
        query: {},
        user: { id: 'u2', role },
      });
      assert.equal(res.status, 200);
      assert.equal(res.body[0].rabTotal, undefined);
    }

    const adminRes = await invokeRouter(loaded.router, {
      method: 'GET',
      url: '/',
      query: {},
      user: { id: 'u3', role: 'ADMIN' },
    });
    assert.equal(adminRes.status, 200);
    assert.equal(adminRes.body[0].rabTotal, 150000000);
  } finally {
    loaded.restore();
  }
});
