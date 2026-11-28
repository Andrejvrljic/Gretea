/** The public game servers. Each one is its own multiplayer room (Durable Object) with its own save games. */
export const SERVERS = [
  { id: 'neon1', name: 'Neon 1' },
  { id: 'neon2', name: 'Neon 2' },
  { id: 'neon3', name: 'Neon 3' },
];
export const isServer = (id) => SERVERS.some((s) => s.id === id);
