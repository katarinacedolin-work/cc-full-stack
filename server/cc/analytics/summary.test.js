const { buildAnalytics, DAYS } = require('./summary');

const now = new Date('2027-01-10T20:00:00Z');
const sale = (status, extra = {}, transitions = []) => ({
  order: { status, listingId: 'a', payout: 10, placedAt: '2027-01-09T20:00:00Z', ...extra },
  transitions,
});

describe('buildAnalytics', () => {
  it('counts paid orders on the day placed and earnings on the day completed', () => {
    const { days, listingStats } = buildAnalytics({
      now,
      views: [],
      reviews: [],
      sales: [
        sale('completed', { updatedAt: '2027-01-10T19:00:00Z' }, [
          { transition: 'transition/mark-received', createdAt: '2027-01-08T20:00:00Z' },
          { transition: 'transition/review-1-by-customer', createdAt: '2027-01-10T19:00:00Z' },
        ]),
        sale('requested'),
        sale('cancelled'),
        sale('pending-payment'),
      ],
    });
    expect(days).toHaveLength(DAYS);
    expect(days[DAYS - 2]).toMatchObject({ orders: 2, earnings: 0 });
    expect(days[DAYS - 3]).toMatchObject({ orders: 0, earnings: 10 });
    expect(listingStats.a.orders).toBe(2);
  });

  it('uses the campus day, not the UTC one', () => {
    const { days } = buildAnalytics({
      now,
      views: [],
      reviews: [],
      sales: [sale('requested', { placedAt: '2027-01-10T05:00:00Z' })],
    });
    expect(days[DAYS - 2].orders).toBe(1);
  });

  it('adds up views, their sources and the star ratings', () => {
    const { days, sources, ratings, listingStats } = buildAnalytics({
      now,
      sales: [],
      reviews: [{ rating: 5 }, { rating: 5 }, { rating: 3 }],
      messages: [{ listingId: 'a', count: 2 }],
      views: [
        { listingId: 'a', day: '2027-01-10', source: 'store', views: 3 },
        { listingId: 'b', day: '2027-01-10', source: 'home', views: 1 },
      ],
    });
    expect(days[DAYS - 1].views).toBe(4);
    expect(listingStats.a.views).toBe(3);
    expect(listingStats.a.messages).toBe(2);
    expect(sources.find(source => source.label === 'Your store page').share).toBe(75);
    expect(ratings).toEqual({ 5: 2, 4: 0, 3: 1, 2: 0, 1: 0 });
  });

  it('has no sources before anything has been viewed', () => {
    expect(buildAnalytics({ now, sales: [], views: [], reviews: [] }).sources).toEqual([]);
  });
});
