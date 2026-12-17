// The recharts components the dashboard draws with, re-exported so that
// hooks/useRecharts.js can load them with one dynamic import.
//
// Importing 'recharts' itself dynamically would hand over the whole package
// namespace, which defeats tree-shaking: the charts chunk grew from 443 KB to
// 515 KB when that was tried. A module of named re-exports keeps it to what
// is used.
export {
  ResponsiveContainer, AreaChart, Area, BarChart, Bar, ComposedChart, Line,
  PieChart, Pie, Cell, Tooltip, XAxis, YAxis, CartesianGrid, ReferenceLine,
} from 'recharts'
