import {databaseJson} from "./db/gateway";
import {channelAnalyticsFilters,type ChannelAnalytics,type ChannelAnalyticsFilters} from "./channel-analytics-input";
export function getChannelAnalytics(filters:ChannelAnalyticsFilters={},adapter=databaseJson){
 const validated=channelAnalyticsFilters.parse(filters);
 return adapter<ChannelAnalytics>("/db/rpc/channel_analytics",{method:"POST",body:JSON.stringify({p_filters:validated})});
}
