import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { MapContainer, TileLayer, Marker, Popup, useMap, Polyline } from 'react-leaflet';
import L from 'leaflet';
import { Trash2, MapPin, Percent, CheckCircle2, Navigation, Locate, Loader2, Play, Square, Info } from 'lucide-react';
import { Bin, getMarkerColor } from './types';

// OSRM Route Data Interface
interface RouteData {
  binId: string;
  coordinates: [number, number][];
  distance: number;
  duration: number;
}

// Fix for default marker icons in Leaflet with React
import 'leaflet/dist/leaflet.css';

const INITIAL_BINS_TEMPLATE: Omit<Bin, 'lat' | 'lng'>[] = [
  { id: "BIN_01", fill: 85, location: "Sector 5 Area" },
  { id: "BIN_02", fill: 40, location: "Market District" },
  { id: "BIN_03", fill: 10, location: "Residential Colony" }
];

const FALLBACK_CENTER: [number, number] = [20.3030, 85.8248];

// Component to handle map panning and view updates
function MapController({ center, zoom, followLocation }: { center: [number, number], zoom: number, followLocation?: [number, number] | null }) {
  const map = useMap();
  
  useEffect(() => {
    if (followLocation) {
      map.panTo(followLocation, { animate: true, duration: 0.5 });
    } else {
      map.setView(center, zoom);
    }
  }, [center, zoom, followLocation, map]);
  
  return null;
}

// Custom Icons
const createBinIcon = (fill: number) => {
  const color = getMarkerColor(fill);
  const colors = {
    red: '#B91C1C', // Deep Red
    yellow: '#D97706', // Darker Yellow
    green: '#059669' // Darker Green
  };

  return L.divIcon({
    className: 'custom-bin-icon',
    html: `<div style="background-color: ${colors[color]}; width: 28px; height: 28px; border-radius: 50% 50% 50% 0; transform: rotate(-45deg); border: 3px solid white; box-shadow: 0 4px 6px rgba(0,0,0,0.3); display: flex; align-items: center; justify-content: center;">
            <div style="width: 10px; height: 10px; background: white; border-radius: 50%; transform: rotate(45deg);"></div>
          </div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 28],
    popupAnchor: [0, -28]
  });
};

const driverIcon = L.divIcon({
  className: 'driver-icon',
  html: `<div style="background-color: #1D4ED8; width: 24px; height: 24px; border-radius: 50%; border: 3px solid white; box-shadow: 0 0 15px rgba(29, 78, 216, 0.6); display: flex; align-items: center; justify-content: center; position: relative;">
          <div style="width: 8px; height: 8px; background: white; border-radius: 50%;"></div>
          <div style="position: absolute; width: 40px; height: 40px; border: 2px solid #1D4ED8; border-radius: 50%; animation: pulse 2s infinite; opacity: 0.5;"></div>
        </div>`,
  iconSize: [24, 24],
  iconAnchor: [12, 12]
});

export default function App() {
  // --- State ---
  const [bins, setBins] = useState<Bin[]>([]);
  const [selectedBin, setSelectedBin] = useState<Bin | null>(null);
  const [mapCenter, setMapCenter] = useState<[number, number]>(FALLBACK_CENTER);
  const [mapZoom, setMapZoom] = useState(14);
  const [userLocation, setUserLocation] = useState<[number, number] | null>(null);
  const [isLocating, setIsLocating] = useState(true);
  const [routes, setRoutes] = useState<RouteData[]>([]);
  
  // Simulation State
  const [isSimulating, setIsSimulating] = useState(false);
  const [simulatedPos, setSimulatedPos] = useState<[number, number] | null>(null);
  const [activeRouteId, setActiveRouteId] = useState<string | null>(null);
  const simulationIntervalRef = useRef<NodeJS.Timeout | null>(null);

  // --- Logic: Routing ---
  const fetchRoute = async (start: [number, number], end: [number, number], binId: string): Promise<RouteData | null> => {
    try {
      const url = `https://router.project-osrm.org/route/v1/driving/${start[1]},${start[0]};${end[1]},${end[0]}?overview=full&geometries=geojson`;
      const response = await fetch(url, { method: 'GET', mode: 'cors' });
      
      if (!response.ok) throw new Error(`OSRM API error: ${response.status}`);
      
      const data = await response.json();
      if (data.code === 'Ok' && data.routes.length > 0) {
        return {
          binId,
          coordinates: data.routes[0].geometry.coordinates.map((coord: any) => [coord[1], coord[0]]),
          distance: data.routes[0].distance,
          duration: data.routes[0].duration
        };
      }
    } catch (error) {
      console.warn(`Routing API failed for bin ${binId}, falling back to straight-line path.`, error);
      
      // Fallback: Create a simple straight-line path with intermediate points for smooth simulation
      const steps = 20;
      const fallbackCoords: [number, number][] = [];
      for (let i = 0; i <= steps; i++) {
        const lat = start[0] + (end[0] - start[0]) * (i / steps);
        const lng = start[1] + (end[1] - start[1]) * (i / steps);
        fallbackCoords.push([lat, lng]);
      }

      return {
        binId,
        coordinates: fallbackCoords,
        distance: 0, // Unknown
        duration: 0  // Unknown
      };
    }
    return null;
  };

  const calculateAllRoutes = async (start: [number, number], currentBins: Bin[]) => {
    const routePromises = currentBins
      .filter(bin => bin.fill > 0)
      .map(bin => fetchRoute(start, [bin.lat, bin.lng], bin.id));
    
    const results = await Promise.all(routePromises);
    setRoutes(results.filter((r): r is RouteData => r !== null));
  };

  // --- Logic: Simulation ---
  const startSimulation = (binId: string) => {
    const route = routes.find(r => r.binId === binId);
    if (!route || !userLocation) return;

    // Reset previous simulation
    if (simulationIntervalRef.current) clearInterval(simulationIntervalRef.current);
    
    setIsSimulating(true);
    setActiveRouteId(binId);
    setSimulatedPos(userLocation);
    setSelectedBin(null); // Close popup

    // Interpolate points for a smoother and slower experience
    // We aim for a high number of steps to ensure "smoothness"
    const interpolationFactor = 15; 
    const interpolatedCoords: [number, number][] = [];
    
    for (let i = 0; i < route.coordinates.length - 1; i++) {
      const start = route.coordinates[i];
      const end = route.coordinates[i + 1];
      for (let j = 0; j < interpolationFactor; j++) {
        const lat = start[0] + (end[0] - start[0]) * (j / interpolationFactor);
        const lng = start[1] + (end[1] - start[1]) * (j / interpolationFactor);
        interpolatedCoords.push([lat, lng]);
      }
    }
    interpolatedCoords.push(route.coordinates[route.coordinates.length - 1]);

    let step = 0;
    const totalSteps = interpolatedCoords.length;
    
    // Smooth movement simulation: 50ms interval provides 20fps which is very smooth for map markers
    simulationIntervalRef.current = setInterval(() => {
      if (step >= totalSteps) {
        stopSimulation();
        // Mark as collected when reached
        handleCollect(binId);
        return;
      }
      
      setSimulatedPos(interpolatedCoords[step]);
      step++;
    }, 60); // 60ms interval for a smooth, cinematic, and slow pace
  };

  const stopSimulation = () => {
    if (simulationIntervalRef.current) {
      clearInterval(simulationIntervalRef.current);
      simulationIntervalRef.current = null;
    }
    setIsSimulating(false);
    setActiveRouteId(null);
    setSimulatedPos(null);
  };

  // --- Logic: Initialization ---
  const initializeAtLocation = useCallback((latitude: number, longitude: number) => {
    const newPos: [number, number] = [latitude, longitude];
    
    const relocatedBins: Bin[] = INITIAL_BINS_TEMPLATE.map((template, index) => {
      const offsets = [
        [0.005, 0.005],
        [-0.004, 0.008],
        [0.007, -0.003]
      ];
      return {
        ...template,
        lat: latitude + offsets[index][0],
        lng: longitude + offsets[index][1]
      };
    });
    
    setBins(relocatedBins);
    setUserLocation(newPos);
    setMapCenter(newPos);
    setMapZoom(15);
    setIsLocating(false);
    
    calculateAllRoutes(newPos, relocatedBins);
  }, []);

  useEffect(() => {
    if (!navigator.geolocation) {
      setIsLocating(false);
      initializeAtLocation(FALLBACK_CENTER[0], FALLBACK_CENTER[1]);
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        initializeAtLocation(position.coords.latitude, position.coords.longitude);
      },
      (error) => {
        initializeAtLocation(FALLBACK_CENTER[0], FALLBACK_CENTER[1]);
        setIsLocating(false);
      },
      { enableHighAccuracy: true }
    );

    return () => {
      if (simulationIntervalRef.current) clearInterval(simulationIntervalRef.current);
    };
  }, [initializeAtLocation]);

  const handleLocateMe = () => {
    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        initializeAtLocation(position.coords.latitude, position.coords.longitude);
      },
      (error) => {
        console.error("Error getting location:", error);
        setIsLocating(false);
        alert("Unable to refresh location.");
      },
      { enableHighAccuracy: true }
    );
  };

  const handleCollect = (binId: string) => {
    setBins(prev => prev.map(bin => 
      bin.id === binId ? { ...bin, fill: 0 } : bin
    ));
    setRoutes(prev => prev.filter(r => r.binId !== binId));
  };

  // --- Render ---
  return (
    <div className="w-full h-screen overflow-hidden bg-slate-900 relative">
      {/* Loading Overlay */}
      {isLocating && bins.length === 0 && (
        <div className="absolute inset-0 z-[3000] bg-slate-900/90 backdrop-blur-xl flex items-center justify-center">
          <div className="flex flex-col items-center gap-6">
            <div className="relative">
              <div className="w-20 h-20 border-4 border-blue-500/20 rounded-full animate-ping absolute" />
              <Loader2 size={80} className="animate-spin text-blue-500 relative" />
            </div>
            <div className="text-center">
              <h2 className="text-white text-xl font-bold tracking-widest uppercase mb-2">SmartBin OS</h2>
              <p className="text-blue-400/60 font-mono text-xs animate-pulse">Initializing GPS Navigation...</p>
            </div>
          </div>
        </div>
      )}

      {/* Main Map Container */}
      <MapContainer 
        center={mapCenter} 
        zoom={mapZoom} 
        style={{ height: '100%', width: '100%' }}
        zoomControl={false}
        className="z-0"
      >
        <MapController 
          center={mapCenter} 
          zoom={mapZoom} 
          followLocation={isSimulating ? simulatedPos : null} 
        />
        
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          className="grayscale contrast-125" // Modern dark-ish look
        />
        
        {/* User / Driver Marker */}
        {(userLocation || simulatedPos) && (
          <Marker 
            position={simulatedPos || userLocation!}
            icon={driverIcon}
            zIndexOffset={1000}
          >
            <Popup>
              <div className="text-xs font-bold p-1">
                {isSimulating ? 'Driver in Transit' : 'Current Location'}
              </div>
            </Popup>
          </Marker>
        )}

        {/* Navigation Routes */}
        {userLocation && routes.map(route => {
          const isActive = activeRouteId === route.binId;
          const isSelected = selectedBin?.id === route.binId;
          
          return (
            <Polyline
              key={route.binId}
              positions={route.coordinates}
              pathOptions={{
                color: isActive || isSelected ? '#1E3A8A' : '#EF4444', // Dark Blue if active/selected, Deep Red otherwise
                weight: isActive || isSelected ? 8 : 4,
                opacity: isActive || isSelected ? 0.9 : 0.4,
                dashArray: isActive || isSelected ? undefined : '10, 15',
                lineJoin: 'round',
                lineCap: 'round'
              }}
            />
          );
        })}

        {/* Bin Markers */}
        {bins.map(bin => (
          <Marker 
            key={bin.id} 
            position={[bin.lat, bin.lng]} 
            icon={createBinIcon(bin.fill)}
            eventHandlers={{
              click: () => {
                if (!isSimulating) setSelectedBin(bin);
              }
            }}
          >
            <Popup>
              <div className="p-3 min-w-[220px] bg-white rounded-lg">
                <div className="flex items-center justify-between mb-4">
                  <span className="font-mono text-[10px] bg-slate-100 text-slate-600 px-2 py-1 rounded font-bold">{bin.id}</span>
                  <div className="flex items-center gap-1.5">
                    <Percent size={14} className="text-slate-400" />
                    <span className={`font-black text-lg ${
                      bin.fill > 80 ? 'text-red-600' : 
                      bin.fill >= 40 ? 'text-amber-600' : 
                      'text-emerald-600'
                    }`}>{bin.fill}%</span>
                  </div>
                </div>
                
                <h3 className="font-bold text-slate-900 mb-1">{bin.location}</h3>
                <p className="text-[10px] text-slate-400 mb-5 flex items-center gap-1">
                  <MapPin size={10} />
                  {bin.lat.toFixed(5)}, {bin.lng.toFixed(5)}
                </p>

                <div className="flex flex-col gap-2">
                  <button
                    onClick={() => startSimulation(bin.id)}
                    disabled={bin.fill === 0 || isSimulating}
                    className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 text-white rounded-xl flex items-center justify-center gap-2 text-xs font-bold transition-all shadow-lg shadow-blue-500/20"
                  >
                    <Play size={14} fill="currentColor" />
                    Start Simulation
                  </button>
                  
                  <button
                    onClick={() => handleCollect(bin.id)}
                    disabled={bin.fill === 0 || isSimulating}
                    className="w-full py-2 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-600 rounded-xl flex items-center justify-center gap-2 text-xs font-bold transition-all"
                  >
                    <CheckCircle2 size={14} />
                    Quick Collect
                  </button>
                </div>
              </div>
            </Popup>
          </Marker>
        ))}
      </MapContainer>

      {/* Floating UI Elements */}
      <div className="absolute top-6 left-6 z-[1000] flex flex-col gap-3">
        <div className="bg-slate-900/90 backdrop-blur-md p-4 rounded-2xl border border-white/10 shadow-2xl flex items-center gap-4">
          <div className="p-3 bg-blue-600 text-white rounded-xl shadow-lg shadow-blue-500/40">
            <Trash2 size={24} />
          </div>
          <div>
            <h1 className="text-white font-black text-lg tracking-tight leading-none">SMARTBIN <span className="text-blue-500">OS</span></h1>
            <p className="text-slate-400 text-[10px] font-mono uppercase tracking-widest mt-1">Navigation Terminal v3.0</p>
          </div>
        </div>

        {isSimulating && (
          <div className="bg-blue-600 p-4 rounded-2xl border border-white/20 shadow-2xl flex items-center gap-4 animate-in slide-in-from-left duration-500">
            <div className="w-10 h-10 bg-white/20 rounded-full flex items-center justify-center animate-pulse">
              <Navigation size={20} className="text-white" />
            </div>
            <div className="flex-1">
              <p className="text-white/60 text-[9px] font-bold uppercase tracking-wider">Active Navigation</p>
              <p className="text-white text-sm font-bold">Simulating Route Traversal...</p>
            </div>
            <button 
              onClick={stopSimulation}
              className="p-2 bg-white/10 hover:bg-white/20 rounded-lg transition-colors"
            >
              <Square size={16} className="text-white" fill="currentColor" />
            </button>
          </div>
        )}
      </div>

      {/* Bottom Status Bar */}
      <div className="absolute bottom-6 left-1/2 -translate-x-1/2 z-[1000] w-full max-w-md px-6">
        <div className="bg-slate-900/90 backdrop-blur-md p-4 rounded-3xl border border-white/10 shadow-2xl flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className={`w-3 h-3 rounded-full ${isSimulating ? 'bg-blue-500 animate-pulse' : 'bg-emerald-500'}`} />
            <span className="text-white text-xs font-bold uppercase tracking-widest">
              {isSimulating ? 'In Transit' : 'System Ready'}
            </span>
          </div>
          <div className="flex items-center gap-4">
            <div className="text-right">
              <p className="text-slate-500 text-[8px] font-bold uppercase">Active Bins</p>
              <p className="text-white text-xs font-mono font-bold">{bins.filter(b => b.fill > 0).length}</p>
            </div>
            <div className="h-8 w-[1px] bg-white/10" />
            <div className="text-right">
              <p className="text-slate-500 text-[8px] font-bold uppercase">Critical</p>
              <p className="text-red-500 text-xs font-mono font-bold">{bins.filter(b => b.fill > 80).length}</p>
            </div>
          </div>
        </div>
      </div>

      <div className="absolute top-6 right-6 z-[1000] flex flex-col gap-2">
        <button
          onClick={handleLocateMe}
          disabled={isLocating}
          className="w-12 h-12 bg-slate-900/90 backdrop-blur-md rounded-xl border border-white/10 shadow-xl flex items-center justify-center text-white hover:bg-slate-800 transition-all disabled:opacity-50"
          title="Recenter & Refresh"
        >
          {isLocating ? <Loader2 size={20} className="animate-spin" /> : <Locate size={20} />}
        </button>
        <div className="w-12 h-12 bg-slate-900/90 backdrop-blur-md rounded-xl border border-white/10 shadow-xl flex items-center justify-center text-white cursor-help" title="Help">
          <Info size={20} />
        </div>
      </div>
    </div>
  );
}
