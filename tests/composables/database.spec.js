/**
 * Browser Database Tests
 *
 * The database (database.js) keeps autosaves, grids and the towns and
 * industry caches. These tests cover what is not already covered through the
 * stores that use it: which grids a lookup finds, clearing away what the game
 * kept in localStorage before, and asking the browser to keep the storage.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  getGrid,
  getGridYears,
  putBoard,
  putGrid,
  readCache,
  writeCache,
  clearOldStorage,
  keepStorage
} from '@/composables/database'
import { SETTINGS_STORAGE_KEY } from '@/stores/settings'
import { reactive } from 'vue'
import { openDB } from 'idb'

/** A stand-in for a grid: the database stores whatever it is given */
const grid = (label) => ({ label, roughness: new Float32Array([1, 2, 3]) })

describe('database', () => {
  describe('grids', () => {
    it('should keep one grid per state, cell size and year', async () => {
      await putGrid({ state: '27', cellSize: 10000, landCoverYear: 2023, grid: grid('a') })
      await putGrid({ state: '27', cellSize: 10000, landCoverYear: 2023, grid: grid('b') })
      await putGrid({ state: '27', cellSize: 5000, landCoverYear: 2023, grid: grid('c') })

      expect((await getGrid('27', 10000, 2023)).grid.label).toBe('b')
      expect((await getGrid('27', 5000, 2023)).grid.label).toBe('c')
      expect(await getGrid('27', 10000, 2022)).toBeUndefined()
    })

    it("should list every year of one state's grid at one cell size, and no other", async () => {
      await putGrid({ state: '27', cellSize: 10000, landCoverYear: 2023, grid: grid('a') })
      await putGrid({ state: '27', cellSize: 10000, landCoverYear: 2019, grid: grid('b') })
      await putGrid({ state: '27', cellSize: 5000, landCoverYear: 2021, grid: grid('c') })
      await putGrid({ state: '28', cellSize: 10000, landCoverYear: 2021, grid: grid('d') })

      expect(await getGridYears('27', 10000)).toEqual([2019, 2023])
    })

    it('should throw away grids kept by the first version, which built them the old way', async () => {
      // A browser that last ran version 1 of the database, with a grid in it
      const old = await openDB('roaring-steel', 1, {
        upgrade(db) {
          db.createObjectStore('autosaves', { keyPath: 'id', autoIncrement: true })
          db.createObjectStore('grids', { keyPath: ['state', 'cellSize', 'landCoverYear'] })
          db.createObjectStore('caches')
        }
      })
      await old.put('grids', { state: '27', cellSize: 10000, landCoverYear: 2023, grid: grid('a') })
      await old.put('caches', 'kept', 'townSites_27')
      old.close()

      expect(await getGrid('27', 10000, 2023)).toBeUndefined()
      // Only the grids and the caches nothing reads now: the rest is kept
      expect(await readCache('townSites_27')).toBe('kept')
    })

    it('should throw away grids kept by version 7, built before the small lakes were dropped', async () => {
      // A browser that last ran version 7, with a grid and a current cache in it
      const old = await openDB('roaring-steel', 7, {
        upgrade(db) {
          db.createObjectStore('autosaves', { keyPath: 'id', autoIncrement: true })
          db.createObjectStore('grids', { keyPath: ['state', 'cellSize', 'landCoverYear'] })
          db.createObjectStore('caches')
        }
      })
      await old.put('grids', { state: '27', cellSize: 10000, landCoverYear: 2023, grid: grid('a') })
      await old.put('caches', 'sites', 'townSites_27')
      old.close()

      expect(await getGrid('27', 10000, 2023)).toBeUndefined()
      expect(await readCache('townSites_27')).toBe('sites')
    })

    it('should throw away the finished towns and test-list jobs earlier versions kept, but not what is read now', async () => {
      // A browser that last ran version 3, with each kind of cache in it
      const old = await openDB('roaring-steel', 3, {
        upgrade(db) {
          db.createObjectStore('autosaves', { keyPath: 'id', autoIncrement: true })
          db.createObjectStore('grids', { keyPath: ['state', 'cellSize', 'landCoverYear'] })
          db.createObjectStore('caches')
        }
      })
      await old.put('caches', 'old towns', 'towns_27')
      await old.put('caches', 'sites', 'townSites_27')
      await old.put('caches', 'test-list jobs', 'industry_27')
      await old.put('caches', 'jobs', 'industryJobs_27')
      old.close()

      expect(await readCache('towns_27')).toBeUndefined()
      expect(await readCache('industry_27')).toBeUndefined()
      expect(await readCache('townSites_27')).toBe('sites')
      expect(await readCache('industryJobs_27')).toBe('jobs')
    })

    it('should throw away only the test-list jobs a version 4 database kept', async () => {
      // A browser that last ran version 4: its town sites are current
      const old = await openDB('roaring-steel', 4, {
        upgrade(db) {
          db.createObjectStore('autosaves', { keyPath: 'id', autoIncrement: true })
          db.createObjectStore('grids', { keyPath: ['state', 'cellSize', 'landCoverYear'] })
          db.createObjectStore('caches')
        }
      })
      await old.put('caches', 'sites', 'townSites_27')
      await old.put('caches', 'test-list jobs', 'industry_27')
      old.close()

      expect(await readCache('industry_27')).toBeUndefined()
      expect(await readCache('townSites_27')).toBe('sites')
    })

    it("should keep a grid's typed arrays as they are", async () => {
      await putGrid({ state: '27', cellSize: 10000, landCoverYear: 2023, grid: grid('a') })

      const { roughness } = (await getGrid('27', 10000, 2023)).grid

      expect(roughness).toBeInstanceOf(Float32Array)
      expect([...roughness]).toEqual([1, 2, 3])
    })
  })

  describe('caches', () => {
    it('should keep reactive store state, which IndexedDB cannot copy as it is', async () => {
      const towns = reactive([{ name: 'Duluth', industries: [{ name: 'Iron' }] }])

      await writeCache('towns_27', { towns })

      expect(await readCache('towns_27')).toEqual({
        towns: [{ name: 'Duluth', industries: [{ name: 'Iron' }] }]
      })
    })

    it('should read nothing, rather than fail, when the database cannot be opened', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      vi.spyOn(indexedDB, 'open').mockImplementation(() => {
        throw new Error('blocked')
      })

      expect(await readCache('towns_27')).toBeUndefined()
      await expect(writeCache('towns_27', {})).resolves.toBeUndefined()
    })
  })

  describe('putBoard', () => {
    const record = { state: '44', cellSize: 5000, landCoverYear: 2022, buildVersion: 2, grid: {} }
    const caches = { townSites_44: { sites: [1] }, industryJobs_44: { codes: ['3361'] } }

    it("puts a prebuilt board's caches and grid into the database", async () => {
      await putBoard(caches, record)

      expect(await readCache('townSites_44')).toEqual(caches.townSites_44)
      expect(await readCache('industryJobs_44')).toEqual(caches.industryJobs_44)
      expect((await getGrid('44', 5000, 2022)).buildVersion).toBe(2)
    })

    it('writes none of it when any of it cannot be written, and says so', async () => {
      // No state: the grid can't be keyed
      const unkeyed = { ...record, state: undefined }

      await expect(putBoard(caches, unkeyed)).rejects.toThrow()

      expect(await readCache('townSites_44')).toBeUndefined()
    })
  })

  describe('clearOldStorage', () => {
    beforeEach(() => localStorage.clear())

    it('should remove the autosaves and caches kept in localStorage before', () => {
      ;[
        'roaringsteel_autosave_0',
        'roaringsteel_autosave_index',
        'cachedGrid_27',
        'towns_27',
        'industries_27',
        'employmentData_27',
        'MSAs_27',
        'industryWindow_27'
      ].forEach((key) => localStorage.setItem(key, 'old'))

      clearOldStorage()

      expect(localStorage.length).toBe(0)
    })

    it('should not stop the game starting when the browser blocks storage', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      // A blocking browser throws on any use of localStorage
      vi.stubGlobal('localStorage', {
        get length() {
          throw new DOMException('The operation is insecure.', 'SecurityError')
        }
      })

      expect(() => clearOldStorage()).not.toThrow()
      expect(warn).toHaveBeenCalledWith(
        'Could not clear old saves from localStorage:',
        expect.any(DOMException)
      )
      vi.unstubAllGlobals()
    })

    it("should leave the player's settings alone", () => {
      localStorage.setItem(SETTINGS_STORAGE_KEY, '{}')
      localStorage.setItem('towns_27', 'old')

      clearOldStorage()

      expect(localStorage.getItem(SETTINGS_STORAGE_KEY)).toBe('{}')
      expect(localStorage.length).toBe(1)
    })
  })

  describe('keepStorage', () => {
    const originalStorage = navigator.storage

    /** Gives the page a storage manager that reports `persisted` */
    function storageThatIs(persisted) {
      const storage = {
        persisted: vi.fn(async () => persisted),
        persist: vi.fn(async () => true)
      }
      Object.defineProperty(navigator, 'storage', { value: storage, configurable: true })
      return storage
    }

    afterEach(() => {
      Object.defineProperty(navigator, 'storage', { value: originalStorage, configurable: true })
    })

    it('should ask the browser to keep the storage', async () => {
      const storage = storageThatIs(false)

      expect(await keepStorage()).toBe(true)

      expect(storage.persist).toHaveBeenCalled()
    })

    it('should not ask again once the storage is kept', async () => {
      // Firefox asks the player each time it is asked
      const storage = storageThatIs(true)

      expect(await keepStorage()).toBe(true)

      expect(storage.persist).not.toHaveBeenCalled()
    })

    it('should do nothing in a browser that cannot keep storage', async () => {
      Object.defineProperty(navigator, 'storage', { value: undefined, configurable: true })

      expect(await keepStorage()).toBe(false)
    })
  })
})
