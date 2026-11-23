import { afterEach, describe, expect, it, vi } from 'vitest';
import { XMLParser } from 'fast-xml-parser';
import {
  DATAVERSE_REQUEST_CONCURRENCY, fetchXmlQuery, queryDataverse, queryMetadataCollection,
  readMetadataRecord, runDataverseRequest, waitForDataverseOperations, withDataverseAbortSignal,
} from './dataverseClient';

const parser = new XMLParser({ ignoreAttributes: false, parseAttributeValue: false });
const annotationKey = '@Microsoft.Dynamics.CRM.fetchxmlpagingcookie';
const moreRecordsKey = '@Microsoft.Dynamics.CRM.morerecords';

function installFetch(response: (xml: string) => Promise<DataverseAPI.FetchXmlResult>) {
  const fetch = vi.fn(response);
  vi.stubGlobal('window', { dataverseAPI: { fetchXmlQuery: fetch } });
  return fetch;
}

describe('FetchXML paging', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(['raw', 'web-api'] as const)('uses the inner cookie for %s responses without changing the query', async (format) => {
    const cookie = '<cookie page="1"><webresourceid last="{ABC}" first="{DEF}" /><name last="a&amp;b%25" first="start" /></cookie>';
    const annotation = format === 'raw' ? cookie
      : `<cookie pagenumber="2" pagingcookie="${encodeURIComponent(encodeURIComponent(cookie))}" istracking="False" />`;
    const fetch = installFetch(async (xml) => {
      const root = parser.parse(xml).fetch;
      expect(root.entity).toEqual({
        attribute: [{ '@_name': 'webresourceid' }, { '@_name': 'name' }],
        order: { '@_attribute': 'webresourceid' },
        '@_name': 'webresource',
      });

      if (root['@_page'] === '1') {
        expect(root['@_paging-cookie']).toBeUndefined();
        return { value: [{ webresourceid: 'first' }], [annotationKey]: annotation, [moreRecordsKey]: true };
      }
      expect(root['@_page']).toBe('2');
      expect(root['@_paging-cookie']).toBe(cookie);
      expect(root['@_count']).toBe('5000');
      return { value: [{ webresourceid: 'last' }], [annotationKey]: annotation, [moreRecordsKey]: false };
    });

    const rows = await fetchXmlQuery(`<fetch distinct="true"><entity name="webresource">
      <attribute name="webresourceid" /><attribute name="name" /><order attribute="webresourceid" />
    </entity></fetch>`);
    expect(rows).toEqual([{ webresourceid: 'first' }, { webresourceid: 'last' }]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('reports a malformed encoded cookie before sending another request', async () => {
    const fetch = installFetch(async () => ({
      value: [{}], [annotationKey]: '<cookie pagingcookie="%invalid" />',
    }));
    await expect(fetchXmlQuery('<fetch><entity name="webresource" /></fetch>'))
      .rejects.toThrow('invalid URL-encoded FetchXML paging cookie');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('does not silently return an incomplete inventory when a required cookie is absent', async () => {
    installFetch(async () => ({ value: [{}], [moreRecordsKey]: true }));
    await expect(fetchXmlQuery('<fetch><entity name="webresource" /></fetch>'))
      .rejects.toThrow('inventory is incomplete');
  });

  it('checks the next page when a full page has no continuation annotations', async () => {
    const fetch = installFetch(async (xml) => ({
      value: parser.parse(xml).fetch['@_page'] === '1'
        ? Array.from({ length: 5000 }, (_, id) => ({ id })) : [{ id: 5000 }],
    }));
    const rows = await fetchXmlQuery('<fetch><entity name="webresource" /></fetch>');
    expect(rows).toHaveLength(5001);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => { resolve = yes; });
  return { promise, resolve };
}

describe('shared Dataverse request scheduling', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('caps mixed FetchXML, OData and metadata requests across collectors', async () => {
    const gates = Array.from({ length: 16 }, () => deferred<void>());
    let active = 0;
    let peak = 0;
    let started = 0;
    const request = async () => {
      const index = started++;
      active += 1;
      peak = Math.max(peak, active);
      await gates[index].promise;
      active -= 1;
      return { value: [{ name: 'sample' }] };
    };
    vi.stubGlobal('window', { dataverseAPI: { queryData: request, fetchXmlQuery: request } });
    const operations = Array.from({ length: 4 }, () => [
      fetchXmlQuery('<fetch top="1"><entity name="solution" /></fetch>'),
      queryDataverse('solutions'),
      queryMetadataCollection('EntityDefinitions'),
      readMetadataRecord('EntityDefinitions(id)'),
    ]).flat();
    await vi.waitFor(() => expect(started).toBe(DATAVERSE_REQUEST_CONCURRENCY));
    gates[0].resolve();
    await vi.waitFor(() => expect(started).toBe(DATAVERSE_REQUEST_CONCURRENCY + 1));
    gates.forEach((gate) => gate.resolve());
    await Promise.all(operations);
    expect(peak).toBe(DATAVERSE_REQUEST_CONCURRENCY);
    expect(started).toBe(16);
    expect(active).toBe(0);
  });

  it('discards queued work on cancellation, drains in-flight work and restores the signal', async () => {
    const controller = new AbortController();
    const gates = Array.from({ length: DATAVERSE_REQUEST_CONCURRENCY }, () => deferred<void>());
    const started: number[] = [];
    let outcomes: PromiseSettledResult<number>[] = [];
    const run = withDataverseAbortSignal(controller.signal, async () => {
      const operations = Array.from({ length: 10 }, (_, index) => runDataverseRequest(async () => {
        started.push(index);
        await gates[index].promise;
        return index;
      }));
      const queued = Promise.allSettled(operations.slice(DATAVERSE_REQUEST_CONCURRENCY));
      await vi.waitFor(() => expect(started).toHaveLength(DATAVERSE_REQUEST_CONCURRENCY));
      controller.abort();
      expect((await queued).every((outcome) => outcome.status === 'rejected' && outcome.reason.name === 'AbortError')).toBe(true);
      expect(started).toEqual([0, 1, 2, 3, 4, 5]);
      gates.forEach((gate) => gate.resolve());
      outcomes = await Promise.allSettled(operations);
    });
    await run;
    expect(outcomes.every((outcome) => outcome.status === 'rejected' && outcome.reason.name === 'AbortError')).toBe(true);
    await expect(runDataverseRequest(async () => 'next run')).resolves.toBe('next run');
  });

  it('releases slots after host errors and starts queued requests in arrival order', async () => {
    const gate = deferred<void>();
    const started: number[] = [];
    const operations = Array.from({ length: 12 }, (_, index) => runDataverseRequest(async () => {
      started.push(index);
      await gate.promise;
      if (index % 2 === 0) throw new Error('Host read failed');
      return index;
    }));
    const outcomes = Promise.allSettled(operations);
    await vi.waitFor(() => expect(started).toHaveLength(DATAVERSE_REQUEST_CONCURRENCY));
    gate.resolve();
    const results = await outcomes;
    expect(started).toEqual(Array.from({ length: 12 }, (_, index) => index));
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(6);
    await expect(runDataverseRequest(async () => 'ok')).resolves.toBe('ok');
  });

  it('waits for sibling collectors before propagating a failure', async () => {
    const gate = deferred<string>();
    let settled = false;
    const result = waitForDataverseOperations([Promise.reject(new Error('Read failed')), gate.promise])
      .catch((error: unknown) => { settled = true; return error; });
    await Promise.resolve();
    await Promise.resolve();
    expect(settled).toBe(false);
    gate.resolve('finished');
    expect(await result).toEqual(new Error('Read failed'));
    expect(settled).toBe(true);
  });
});
