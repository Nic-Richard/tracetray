import type { GoalTrend, GroupShifts, PageChange, Timeseries, UxTrends } from "@tracetray/shared";
import GoalTrendChart from "../../web/src/components/GoalTrendChart";
import GroupShiftsView from "../../web/src/components/GroupShiftsView";
import TrendCharts from "../../web/src/components/TrendCharts";
import TrafficPanel from "../../web/src/components/TrafficPanel";
import { mount } from "./bridge";

mount<{ trends: UxTrends; goal: GoalTrend; visits: Timeseries; shifts: GroupShifts; changes: PageChange[]; dark: boolean }>(({ trends, goal, visits, shifts, changes }) =>
  <main><TrafficPanel timeseries={visits} /><GoalTrendChart trend={goal} changes={changes} /><GroupShiftsView shifts={shifts} /><TrendCharts points={trends.points} changes={changes} /></main>
);
