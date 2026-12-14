import { listen } from '@tauri-apps/api/event'
import { createPinia, setActivePinia } from 'pinia'
import { shouldStripSshTunnel } from '@/common'
import { connectionApi } from '@/datasources'
import { ConnectionStatus, useConnectionStore } from '@/store/connectionStore'
import { useEntitlementStore } from '@/store/entitlementStore'

jest.mock('@tauri-apps/api/event', () => ({
  listen: jest.fn().mockResolvedValue(jest.fn()),
}))
jest.mock('@/datasources', () => ({
  connectionApi: {
    connect: jest.fn(),
    test: jest.fn(),
  },
}))
jest.mock('@/common', () => ({
  markSshTunnelStripped: jest.fn(),
  shouldStripSshTunnel: jest.fn(),
}))
jest.mock('@/store/entitlementStore', () => ({
  useEntitlementStore: jest.fn(),
}))
jest.mock('@/store/sshProfileStore', () => ({
  useSshProfileStore: jest.fn(),
  profileToTransportLayer: jest.fn(),
}))

describe('connection recovery events', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    jest.clearAllMocks()
  })

  it('keeps connection flags and status synchronized through a failed reconnect and recovery', async () => {
    const store = useConnectionStore()
    store.connections = [
      { id: 'test', isConnected: true } as typeof store.connections[number],
    ]
    store.activeConnectionId = 'test'
    store.currentDatabases.test = 'sample_database'
    await store.startStateListener()
    const handler = jest.mocked(listen).mock.calls[0][1]
    const changeState = (state: string) => handler({
      event: 'connection-state-changed',
      id: 0,
      payload: { connection_id: 'test', state, error: null },
    })

    changeState('dead')
    expect(store.getConnectionStatus('test')).toBe(ConnectionStatus.ERROR)
    expect(store.connections[0].isConnected).toBe(false)
    changeState('reconnecting')
    expect(store.getConnectionStatus('test')).toBe(ConnectionStatus.CONNECTING)
    expect(store.connections[0].isConnected).toBe(false)
    changeState('dead')
    expect(store.getConnectionStatus('test')).toBe(ConnectionStatus.ERROR)
    changeState('healthy')
    expect(store.getConnectionStatus('test')).toBe(ConnectionStatus.CONNECTED)
    expect(store.connections[0].isConnected).toBe(true)
    expect(store.activeConnectionId).toBe('test')
    expect(store.currentDatabases.test).toBe('sample_database')
  })

  it('strips both transport_layers and sshTunnel on connect and test when the plan drops SSH tunnels', async () => {
    jest.mocked(useEntitlementStore).mockReturnValue({
      isLocalUltimate: false,
    } as ReturnType<typeof useEntitlementStore>)
    jest.mocked(shouldStripSshTunnel).mockReturnValue(true)
    jest.mocked(connectionApi.connect).mockResolvedValue({
      connection_id: 'conn-1',
      is_connected: true,
      server_version: 'PostgreSQL 16',
    } as Awaited<ReturnType<typeof connectionApi.connect>>)
    jest.mocked(connectionApi.test).mockResolvedValue({
      is_connected: true,
      server_version: 'PostgreSQL 16',
    } as Awaited<ReturnType<typeof connectionApi.test>>)

    const store = useConnectionStore()
    const savedTunnel = {
      enabled: true,
      profileIds: ['hop-1'],
    }
    const connection = {
      id: 'conn-1',
      name: 'Prod',
      type: 'postgresql',
      host: 'db.internal',
      port: 5432,
      username: 'app',
      database: 'main',
      ssl: { mode: 'prefer' },
      sshTunnel: savedTunnel,
      isConnected: false,
    } as unknown as typeof store.connections[number]
    store.connections = [connection]

    await store.connect('conn-1')
    expect(connectionApi.connect).toHaveBeenCalledWith(expect.objectContaining({
      transport_layers: null,
      sshTunnel: null,
    }))
    expect(store.connections[0].sshTunnel).toEqual(savedTunnel)

    const tested = await store.testConnection(connection)
    expect(tested).toBe(true)
    expect(connectionApi.test).toHaveBeenCalledWith(expect.objectContaining({
      transport_layers: null,
      sshTunnel: null,
    }))
  })
})
