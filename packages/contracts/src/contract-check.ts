// Contract tests (testing strategy §2, the contract layer): a response the API sent, checked against
// the contract of the route that answered. The API's integration tests check every response they
// receive this way, so a handler cannot answer what its contract does not document.
import { etagOf } from './headers.ts';
import { isProblemSchema, Problem, PROBLEM_CONTENT_TYPE } from './problem.ts';
import { type HttpStatus, pipelineStatusesOf, type RouteContract } from './route.ts';

/** A response as a client received it. */
export interface ObservedResponse {
  readonly status: number;
  /** The `Content-Type` header, if any. */
  readonly contentType: string | null;
  /** The `ETag` header, if any. */
  readonly etag?: string | null;
  /** The parsed JSON body; `undefined` when the body was empty. */
  readonly body: unknown;
}

/** `/admin/v1/stores/{storeId}` → a pattern matching one concrete path of it. */
function pathPattern(path: string): RegExp {
  const escaped = path
    .split(/\{[^}]+\}/)
    .map((part) => part.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('[^/]+');
  return new RegExp(`^${escaped}$`);
}

const patterns = new WeakMap<RouteContract, RegExp>();

/** How many path parameters a route has: the fewer, the more specific. */
function parametersOf(route: RouteContract): number {
  return route.path.split('{').length - 1;
}

/**
 * The route that answers `method` on a concrete path (without the query string), if any. As the
 * server's router does, a static segment wins over a parameter: `/collections/rule-matches` is
 * not `/collections/{collectionId}`.
 */
export function findRouteContract(
  routes: readonly RouteContract[],
  method: string,
  pathname: string,
): RouteContract | undefined {
  const upper = method.toUpperCase();
  let found: RouteContract | undefined;
  for (const route of routes) {
    if (route.method !== upper) continue;
    let pattern = patterns.get(route);
    if (pattern === undefined) {
      pattern = pathPattern(route.path);
      patterns.set(route, pattern);
    }
    if (!pattern.test(pathname)) continue;
    if (found === undefined || parametersOf(route) < parametersOf(found)) found = route;
  }
  return found;
}

const JSON_TYPE = /^application\/json\b/;
const PROBLEM_TYPE = new RegExp(`^${PROBLEM_CONTENT_TYPE.replace('+', '\\+')}\\b`);

/**
 * What is wrong with a response, by its route's contract; empty when nothing is. A response must
 * have a status the route declares, or one the request pipeline answers (`pipelineStatusesOf`) with
 * problem details. Its body must match the declared schema exactly: a field the schema does not
 * declare is reported, as it would be a leak. A versioned resource must come with its `ETag`, and
 * a cacheable one with some `ETag`; the latter may also answer 304.
 */
export function checkResponse(route: RouteContract, response: ObservedResponse): string[] {
  const where = `${route.operationId} ${String(response.status)}`;
  if (route.cacheable === true && response.status === 304) {
    return response.body === undefined && hasEtag(response)
      ? []
      : [`${where}: an unchanged response has its ETag and no body`];
  }
  const declared = route.responses[response.status as HttpStatus];
  if (declared === undefined) {
    if (!pipelineStatusesOf(route).includes(response.status as HttpStatus)) {
      return [`${where}: the contract declares no ${String(response.status)} response`];
    }
    return checkProblem(where, response);
  }
  if (declared === null) {
    return response.body === undefined ? [] : [`${where}: the response must have no body`];
  }
  const problems: string[] = [];
  const problem = isProblemSchema(declared);
  const expectedType = problem ? PROBLEM_TYPE : JSON_TYPE;
  if (!expectedType.test(response.contentType ?? '')) {
    problems.push(`${where}: unexpected content type ${response.contentType ?? '(none)'}`);
  }
  const parsed = declared.safeParse(response.body);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path.join('.') || '(body)');
    problems.push(`${where}: the body does not match the contract at ${fields.join(', ')}`);
  } else if (!sameJson(parsed.data, response.body)) {
    problems.push(`${where}: the body has fields or values the contract does not declare`);
  }
  if (problem) problems.push(...checkProblemStatus(where, response));
  if (route.cacheable === true && response.status === route.successStatus && !hasEtag(response)) {
    problems.push(`${where}: a cacheable response must have an ETag`);
  }
  if (route.versioned === true && (response.status === route.successStatus || problem)) {
    problems.push(...checkEtag(where, response, problem));
  }
  return problems;
}

function hasEtag({ etag }: ObservedResponse): boolean {
  return typeof etag === 'string' && etag !== '';
}

function checkProblem(where: string, response: ObservedResponse): string[] {
  if (!PROBLEM_TYPE.test(response.contentType ?? '')) {
    return [`${where}: a problem must be ${PROBLEM_CONTENT_TYPE}`];
  }
  if (!Problem.safeParse(response.body).success) {
    return [`${where}: the body is not problem details`];
  }
  return checkProblemStatus(where, response);
}

function checkProblemStatus(where: string, response: ObservedResponse): string[] {
  const status: unknown =
    typeof response.body === 'object' && response.body !== null
      ? Reflect.get(response.body, 'status')
      : undefined;
  return status === response.status ? [] : [`${where}: the problem's status differs`];
}

function checkEtag(where: string, response: ObservedResponse, conflict: boolean): string[] {
  const body = response.body as Record<string, unknown> | undefined;
  const resource = conflict ? (body?.current as Record<string, unknown> | undefined) : body;
  const version = resource?.version;
  if (typeof version !== 'number') return [];
  return response.etag === etagOf(version)
    ? []
    : [`${where}: the ETag must be ${etagOf(version)}, not ${response.etag ?? '(none)'}`];
}

/** Whether two JSON values are equal; object keys in any order. */
function sameJson(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (typeof left !== 'object' || typeof right !== 'object' || left === null || right === null) {
    return false;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((item, index) => sameJson(item, right[index]))
    );
  }
  const leftKeys = Object.keys(left);
  return (
    leftKeys.length === Object.keys(right).length &&
    leftKeys.every(
      (key) =>
        Object.hasOwn(right, key) && sameJson(Reflect.get(left, key), Reflect.get(right, key)),
    )
  );
}
