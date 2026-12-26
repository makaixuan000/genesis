import * as charts from 'echarts/core'
import { LineChart } from 'echarts/charts'
import { GridComponent, TooltipComponent, LegendComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
charts.use([LineChart, GridComponent, TooltipComponent, LegendComponent, CanvasRenderer])
export const createChart = charts.init
