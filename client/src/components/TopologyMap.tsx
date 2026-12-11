import { useState } from 'react';
import { Network } from 'lucide-react';
import type { NetworkLink, NetworkNode, NodeHealth } from '../types.ts';

interface TopologyMapProps {
  nodes: NetworkNode[];
  links: NetworkLink[];
}

const HEALTH_COLORS: Record<NodeHealth, { fill: string; stroke: string; label: string }> = {
  healthy: { fill: '#0b2920', stroke: '#10b981', label: 'HEALTHY' },
  degraded: { fill: '#2c2009', stroke: '#f59e0b', label: 'DEGRADED' },
  critical: { fill: '#351017', stroke: '#ef4444', label: 'CRITICAL' },
  draining: { fill: '#181e3b', stroke: '#818cf8', label: 'DRAINING (STANDBY ACTIVE)' },
};

const LINK_COLORS: Record<NetworkLink['status'], string> = {
  up: '#264063',
  degraded: '#f59e0b',
  down: '#ef4444',
};

export function TopologyMap({ nodes, links }: TopologyMapProps) {
  const [selectedId, setSelectedId] = useState<string>('upf-01');
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const selectedNode = nodeMap.get(selectedId) ?? nodes[0];

  return (
    <div className="card">
      <div className="card-header">
        <h2 className="section-title">
          <Network size={16} color="#38bdf8" />
          Live 4G/5G Packet Core Topology
        </h2>
        <div style={{ display: 'flex', gap: 8, fontSize: 11, color: '#8b9bb4' }}>
          <span><strong style={{ color: '#10b981' }}>●</strong> Healthy</span>
          <span><strong style={{ color: '#f59e0b' }}>●</strong> Degraded</span>
          <span><strong style={{ color: '#ef4444' }}>●</strong> Critical</span>
          <span><strong style={{ color: '#818cf8' }}>●</strong> Drained</span>
        </div>
      </div>

      <div className="topology-wrap">
        <svg viewBox="0 0 950 400" width="100%" height="auto" role="img" aria-label="Packet Core Network Topology">
          <defs>
            <pattern id="grid" width="32" height="32" patternUnits="userSpaceOnUse">
              <path d="M 32 0 L 0 0 0 32" fill="none" stroke="#111c30" strokeWidth="1" />
            </pattern>
          </defs>
          <rect width="950" height="400" fill="url(#grid)" />

          {/* Generation labels */}
          <text x="18" y="26" fill="#64748b" fontSize="11" fontWeight="700">
            5G SA CORE (AMF / SMF / UPF)
          </text>
          <text x="18" y="388" fill="#64748b" fontSize="11" fontWeight="700">
            4G EPC (MME / SGW / PGW) &amp; SHARED POLICY / DIAMETER
          </text>

          {/* Links */}
          {links.map((link) => {
            const src = nodeMap.get(link.source);
            const tgt = nodeMap.get(link.target);
            if (!src || !tgt) return null;
            const mx = (src.x + tgt.x) / 2;
            const my = (src.y + tgt.y) / 2;
            const color = LINK_COLORS[link.status];
            return (
              <g key={link.id}>
                <line
                  x1={src.x}
                  y1={src.y}
                  x2={tgt.x}
                  y2={tgt.y}
                  stroke={color}
                  strokeWidth={link.status === 'up' ? 2 : 3}
                  strokeDasharray={link.status === 'down' ? '6 4' : undefined}
                />
                <rect
                  x={mx - 34}
                  y={my - 9}
                  width="68"
                  height="16"
                  rx="4"
                  fill="#0a1220"
                  stroke={color}
                  strokeWidth="0.8"
                />
                <text
                  x={mx}
                  y={my + 2.5}
                  textAnchor="middle"
                  fill={link.status === 'up' ? '#94a3b8' : color}
                  fontSize="8.5"
                  fontFamily="monospace"
                >
                  {link.iface}
                </text>
              </g>
            );
          })}

          {/* Nodes */}
          {nodes.map((node) => {
            const palette = HEALTH_COLORS[node.status];
            const isSelected = selectedNode?.id === node.id;
            return (
              <g
                key={node.id}
                transform={`translate(${node.x}, ${node.y})`}
                style={{ cursor: 'pointer' }}
                onClick={() => setSelectedId(node.id)}
              >
                {node.status === 'critical' && (
                  <circle r="33" fill="none" stroke="#ef4444" strokeWidth="2" opacity="0.45">
                    <animate attributeName="r" values="28;38;28" dur="1.6s" repeatCount="indefinite" />
                    <animate attributeName="opacity" values="0.7;0.1;0.7" dur="1.6s" repeatCount="indefinite" />
                  </circle>
                )}
                <rect
                  x="-54"
                  y="-25"
                  width="108"
                  height="50"
                  rx="10"
                  fill={palette.fill}
                  stroke={isSelected ? '#38bdf8' : palette.stroke}
                  strokeWidth={isSelected ? 2.6 : 1.8}
                />
                <text
                  x="0"
                  y="-5"
                  textAnchor="middle"
                  fill="#f8fafc"
                  fontSize="11"
                  fontWeight="700"
                >
                  {node.role}
                </text>
                <text
                  x="0"
                  y="10"
                  textAnchor="middle"
                  fill="#cbd5e1"
                  fontSize="9.5"
                >
                  {node.name.replace(' (Primary)', '').replace(' (Standby)', ' ✦')}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {selectedNode && (
        <div className="node-inspector">
          <div>
            <strong>{selectedNode.name}</strong>{' '}
            <span className="mono" style={{ color: '#8b9bb4', fontSize: 11 }}>
              [{selectedNode.generation} · {selectedNode.region}]
            </span>{' '}
            <span
              className={`badge ${
                selectedNode.status === 'healthy'
                  ? 'badge-healthy'
                  : selectedNode.status === 'draining'
                    ? 'badge-draining'
                    : selectedNode.status === 'critical'
                      ? 'badge-critical'
                      : 'badge-major'
              }`}
            >
              {HEALTH_COLORS[selectedNode.status].label}
            </span>
          </div>
          <div className="inspector-metrics">
            <span>Sessions: {selectedNode.metrics.activeSessions.toLocaleString()}</span>
            <span>Attach: {selectedNode.metrics.attachSuccessRate.toFixed(1)}%</span>
            <span>Loss: {selectedNode.metrics.packetLossPct.toFixed(2)}%</span>
            <span>RTT: {selectedNode.metrics.latencyMs}ms</span>
            {selectedNode.metrics.ipPoolUsedPct > 0 && (
              <span>IP Pool: {selectedNode.metrics.ipPoolUsedPct}%</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
