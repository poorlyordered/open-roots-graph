<?php

declare(strict_types=1);

namespace OpenRoots\WebtreesApi;

use Fisharebest\Webtrees\Contracts\UserInterface;
use Fisharebest\Webtrees\Http\Exceptions\HttpException;
use Fisharebest\Webtrees\Http\Routing\Route;
use Fisharebest\Webtrees\Http\Routing\RouteCollection;
use Fisharebest\Webtrees\Http\Routing\RouteMatcher;
use Fisharebest\Webtrees\Services\TreeService;
use Fisharebest\Webtrees\Tree;
use Fisharebest\Webtrees\Module\AbstractModule;
use Fisharebest\Webtrees\Module\ModuleCustomInterface;
use Fisharebest\Webtrees\Module\ModuleCustomTrait;
use Fisharebest\Webtrees\Registry;
use Fisharebest\Webtrees\Services\UserService;
use Fisharebest\Webtrees\Session;
use OpenRoots\WebtreesApi\Http\ChangeController;
use OpenRoots\WebtreesApi\Http\ChangesController;
use OpenRoots\WebtreesApi\Http\FactsController;
use OpenRoots\WebtreesApi\Http\FamilyController;
use OpenRoots\WebtreesApi\Http\IndividualController;
use OpenRoots\WebtreesApi\Http\NamesController;
use OpenRoots\WebtreesApi\Http\RecordListController;
use OpenRoots\WebtreesApi\Http\RevertController;
use OpenRoots\WebtreesApi\Http\SearchController;
use OpenRoots\WebtreesApi\Http\SourceController;
use OpenRoots\WebtreesApi\Http\SourcesController;
use OpenRoots\WebtreesApi\Http\StatusController;
use OpenRoots\WebtreesApi\Http\TreeController;
use OpenRoots\WebtreesApi\Http\TreesController;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;
use Psr\Http\Server\MiddlewareInterface;
use Psr\Http\Server\RequestHandlerInterface;
use Throwable;

/**
 * A token-protected JSON API for open-roots-graph. It reads accepted data and
 * writes reviewed names and birth/death facts as pending changes for a moderator
 * to accept.
 *
 * Routes live under /api/openroots/v1. The module is also a middleware: for its
 * own routes it checks the token, runs the request as the configured webtrees
 * user, and turns errors into JSON. Other requests pass through untouched.
 */
final class OpenRootsApiModule extends AbstractModule implements ModuleCustomInterface, MiddlewareInterface
{
    use ModuleCustomTrait;

    public const string VERSION = '0.3.0';

    public const string PREFIX = '/api/openroots/v1';

    public function title(): string
    {
        return 'Open Roots API';
    }

    public function description(): string
    {
        return 'JSON API used by open-roots-graph. Reads accepted data; writes only reviewed names and birth/death facts, as pending changes.';
    }

    public function customModuleAuthorName(): string
    {
        return 'Open Roots Graph';
    }

    public function customModuleVersion(): string
    {
        return self::VERSION;
    }

    public function boot(): void
    {
        $routes = Registry::container()->get(RouteCollection::class);

        $routes->group(self::PREFIX, [], static function (RouteCollection $routes): void {
            $routes->add('/status', StatusController::class);
            $routes->add('/trees', TreesController::class);
            $routes->add('/trees/{tree}', TreeController::class);
            $routes->add('/trees/{tree}/records', RecordListController::class);
            $routes->add('/trees/{tree}/changes', ChangesController::class);
            $routes->add('/trees/{tree}/changes/{change_id}', ChangeController::class);
            $routes->add('/trees/{tree}/changes/{change_id}/revert', RevertController::class);
            $routes->add('/trees/{tree}/search', SearchController::class);
            $routes->add('/trees/{tree}/individuals/{xref}', IndividualController::class);
            $routes->add('/trees/{tree}/individuals/{xref}/names', NamesController::class);
            $routes->add('/trees/{tree}/individuals/{xref}/facts', FactsController::class);
            $routes->add('/trees/{tree}/families/{xref}', FamilyController::class);
            $routes->add('/trees/{tree}/sources', SourcesController::class);
            $routes->add('/trees/{tree}/sources/{xref}', SourceController::class);
        });
    }

    public function process(ServerRequestInterface $request, RequestHandlerInterface $handler): ResponseInterface
    {
        $route = $request->getAttribute('route');

        if (!$route instanceof Route || !str_starts_with($route->controller, __NAMESPACE__ . '\\Http\\')) {
            return $handler->handle($request);
        }

        try {
            $config = ApiConfig::load();

            if (!$config->isConfigured()) {
                throw new ApiException(503, 'The Open Roots API has no token configured.');
            }

            if (!$config->tokenMatches(self::bearerToken($request))) {
                throw new ApiException(401, 'Missing or invalid API token.');
            }

            $user = Registry::container()->get(UserService::class)->findByUserName($config->userName());

            if ($user === null) {
                throw new ApiException(503, 'The configured webtrees user does not exist.');
            }

            // Run this request as the configured user, then log out again before
            // the session is saved, so no logged-in session is left behind.
            Session::put('wt_user', $user->id());
            Registry::container()->set(UserInterface::class, $user);

            try {
                $request  = $this->resolveTreeAsUser($request->withAttribute('user', $user));
                $response = $handler->handle($request);
            } finally {
                Session::forget('wt_user');
            }

            return $response->withHeader('cache-control', 'no-store');
        } catch (ApiException $exception) {
            return Json::error($exception->status, $exception->getMessage());
        } catch (HttpException $exception) {
            return Json::error($exception->getCode() ?: 500, $exception->getMessage());
        } catch (Throwable $exception) {
            return Json::error(500, $exception::class . ': ' . $exception->getMessage());
        }
    }

    /**
     * The router looked up {tree} before this middleware logged in, so private
     * trees came back as missing. Look the tree up again as the acting user.
     */
    private function resolveTreeAsUser(ServerRequestInterface $request): ServerRequestInterface
    {
        Registry::cache()->array()->forget('all-trees');

        $base_path = parse_url((string) $request->getAttribute('base_url'), PHP_URL_PATH);
        $path      = $request->getUri()->getPath();

        if (is_string($base_path) && $base_path !== '' && str_starts_with($path, $base_path)) {
            $path = substr($path, strlen($base_path));
        }

        $matcher   = new RouteMatcher(Registry::container()->get(RouteCollection::class), Registry::container());
        $tree_name = $matcher->match($path)->attributes['tree'] ?? null;

        if (!is_string($tree_name)) {
            return $request;
        }

        $tree = Registry::container()->get(TreeService::class)->all()->get($tree_name);

        if ($tree instanceof Tree) {
            Registry::container()->set(Tree::class, $tree);
        }

        return $request->withAttribute('tree', $tree);
    }

    private static function bearerToken(ServerRequestInterface $request): string
    {
        $header = $request->getHeaderLine('authorization');

        if (preg_match('/^Bearer\s+(\S+)$/i', $header, $match) === 1) {
            return $match[1];
        }

        // Some PHP set-ups drop the Authorization header, so accept a custom one too.
        return $request->getHeaderLine('x-openroots-token');
    }
}
