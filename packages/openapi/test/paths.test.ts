import { describe, expect, it } from 'vitest';
import { PathError, toOpenApiPaths } from '../src/paths.js';

const templates = (path: string): string[] =>
  toOpenApiPaths(path).map((variant) => variant.template);

describe('toOpenApiPaths', () => {
  it('turns parameters into templates', () => {
    expect(toOpenApiPaths('/users/:id/posts/:postId')).toEqual([
      {
        template: '/users/{id}/posts/{postId}',
        params: [
          { name: 'id', wildcard: false },
          { name: 'postId', wildcard: false },
        ],
      },
    ]);
    expect(templates('/')).toEqual(['/']);
    expect(templates('/files/:name.:ext')).toEqual(['/files/{name}.{ext}']);
    expect(templates('/a/:$id_2')).toEqual(['/a/{$id_2}']);
  });

  it('reads quoted names, escapes and wildcards', () => {
    expect(templates('/users/:"user-id"')).toEqual(['/users/{user-id}']);
    expect(templates('/time/12\\:30')).toEqual(['/time/12:30']);
    expect(toOpenApiPaths('/files/*rest')).toEqual([
      { template: '/files/{rest}', params: [{ name: 'rest', wildcard: true }] },
    ]);
  });

  it('expands optional parts, longest first', () => {
    expect(templates('/users{/:id}')).toEqual(['/users/{id}', '/users']);
    expect(templates('/a{/:b{/:c}}')).toEqual(['/a/{b}/{c}', '/a/{b}', '/a']);
    expect(templates('/api{/v1}/items{.:format}')).toEqual([
      '/api/v1/items.{format}',
      '/api/v1/items',
      '/api/items.{format}',
      '/api/items',
    ]);
  });

  it('refuses paths it cannot express', () => {
    expect(() => toOpenApiPaths('/a{b')).toThrow(PathError);
    expect(() => toOpenApiPaths('/a}b')).toThrow(PathError);
    expect(() => toOpenApiPaths('/a/:"b')).toThrow(PathError);
    expect(() => toOpenApiPaths('/a/\\{b')).toThrow(PathError);
    expect(() =>
      toOpenApiPaths('/{a}{b}{c}{d}{e}'.replace(/\{(\w)\}/g, '{/$1}')),
    ).toThrow(PathError);
  });
});
