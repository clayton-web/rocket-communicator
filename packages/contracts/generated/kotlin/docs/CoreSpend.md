
# CoreSpend

## Properties
| Name | Type | Description | Notes |
| ------------ | ------------- | ------------- | ------------- |
| **committed** | [**java.math.BigDecimal**](java.math.BigDecimal.md) | Worst-case hold. Reservation rows plus commitments without one. Not spend and not what the ceilings count. |  |
| **calculated** | [**java.math.BigDecimal**](java.math.BigDecimal.md) | Settled actual usage cost. |  |
| **measurementClass** | **kotlin.String** |  |  |
| **countedAgainstCeiling** | [**java.math.BigDecimal**](java.math.BigDecimal.md) | What the task and month ceilings count. A settled call counts its actual cost; an outstanding or uncertain call counts its reservation. Each call is counted once. Never add it to calculated. |  [optional] |



